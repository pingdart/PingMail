use crate::db::{extract_header_value, EngineDb};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use ed25519_dalek::pkcs8::DecodePrivateKey as _;
use ed25519_dalek::Signer as _;
use hickory_resolver::config::{ResolverConfig, ResolverOpts};
use hickory_resolver::Resolver;
use rsa::pkcs1v15::SigningKey as RsaSigningKey;
use rsa::signature::SignatureEncoding as _;
use rsa::RsaPrivateKey;
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const MAX_OUTBOUND_BYTES: usize = 25 * 1024 * 1024;
const MAX_PER_DOMAIN_PER_MIN: u32 = 60;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SmtpSendOutcome {
    Delivered,
    TempFail(String),
    PermFail(String),
}

#[derive(Debug, Clone)]
pub struct OutboundConfig {
    pub hostname: String,
    pub smtp_port: u16,
    pub mx_override: Option<String>, // e.g. "127.0.0.1:2525" for local test harness
    pub enable_starttls: bool,
    pub base_backoff_secs: u64,
}

impl OutboundConfig {
    pub fn from_env(hostname: String) -> Self {
        Self {
            hostname,
            smtp_port: env::var("OUTBOUND_SMTP_PORT")
                .ok()
                .and_then(|s| s.parse().ok())
                .unwrap_or(25),
            mx_override: env::var("OUTBOUND_MX_OVERRIDE").ok().filter(|s| !s.is_empty()),
            enable_starttls: env::var("OUTBOUND_STARTTLS").map(|v| v != "false").unwrap_or(true),
            base_backoff_secs: env::var("OUTBOUND_BACKOFF_SECS")
                .ok()
                .and_then(|s| s.parse().ok())
                .unwrap_or(60),
        }
    }
}

pub struct RateTracker {
    windows: Mutex<HashMap<String, (Instant, u32)>>,
}

impl RateTracker {
    pub fn default_test() -> Self {
        Self::new()
    }
    fn new() -> Self {
        Self {
            windows: Mutex::new(HashMap::new()),
        }
    }

    fn allow(&self, domain: &str) -> bool {
        let Ok(mut map) = self.windows.lock() else { return true; };
        let now = Instant::now();
        let entry = map.entry(domain.to_lowercase()).or_insert((now, 0));
        if now.duration_since(entry.0) >= Duration::from_secs(60) {
            *entry = (now, 1);
            return true;
        }
        if entry.1 >= MAX_PER_DOMAIN_PER_MIN {
            return false;
        }
        entry.1 += 1;
        true
    }
}

pub fn spawn_outbound_worker(db: EngineDb, hostname: String, running: Arc<AtomicBool>) {
    let cfg = OutboundConfig::from_env(hostname);
    let worker_id = format!("rust-worker-{}", Uuid::new_v4().to_string().split('-').next().unwrap_or("0"));
    let rate = Arc::new(RateTracker::new());

    thread::spawn(move || {
        while running.load(Ordering::SeqCst) {
            match db.claim_next_pending_job(&worker_id) {
                Ok(Some(job)) => {
                    process_job(&db, &cfg, &rate, &job);
                }
                Ok(None) => {
                    thread::sleep(Duration::from_secs(2));
                }
                Err(err) => {
                    eprintln!(
                        "{{\"level\":\"warn\",\"service\":\"pingdart-mail-engine\",\"msg\":\"outbound worker claim error\",\"error\":\"{}\"}}",
                        err.replace('"', "'")
                    );
                    thread::sleep(Duration::from_secs(3));
                }
            }
        }
    });
}

pub fn process_job(
    db: &EngineDb,
    cfg: &OutboundConfig,
    rate: &RateTracker,
    job: &crate::db::OutboundQueueJob,
) {
    let recipient_domain = job.recipient.split('@').nth(1).unwrap_or("").trim().to_lowercase();
    if recipient_domain.is_empty() {
        let _ = db.mark_queue_dlq(&job.id, job.attempts + 1, "Invalid recipient domain");
        deliver_bounce(db, cfg, job, "550 5.1.1 Invalid recipient address");
        return;
    }

    if !rate.allow(&recipient_domain) {
        let _ = db.mark_queue_retry(&job.id, job.attempts + 1, 60, "Outbound domain rate limit reached");
        return;
    }

    let raw_bytes = match fs::read(&job.blob_path) {
        Ok(b) => b,
        Err(e) => {
            if job.attempts < 2 && e.kind() == std::io::ErrorKind::NotFound {
                let _ = db.mark_queue_retry(&job.id, job.attempts + 1, 5, &format!("Waiting for .eml blob: {e}"));
                return;
            }
            let _ = db.mark_queue_dlq(&job.id, job.attempts + 1, &format!("Missing .eml blob: {e}"));
            deliver_bounce(db, cfg, job, "550 5.3.0 Message blob unavailable");
            return;
        }
    };

    if raw_bytes.len() > MAX_OUTBOUND_BYTES {
        let _ = db.mark_queue_dlq(&job.id, job.attempts + 1, "Message exceeds 25 MB outbound limit");
        deliver_bounce(db, cfg, job, "552 5.3.4 Message size exceeds fixed maximum");
        return;
    }

    let sender_domain = job.from_addr.split('@').nth(1).unwrap_or(&cfg.hostname).to_lowercase();
    let signed_eml = if let Some(dkim) = db.get_active_dkim_key(&sender_domain) {
        sign_eml_with_dkim(&raw_bytes, &sender_domain, &dkim.selector, &dkim.algorithm, &dkim.private_key_pem)
            .unwrap_or(raw_bytes)
    } else {
        raw_bytes
    };

    let targets: Vec<(String, u16)> = if let Some(ov) = &cfg.mx_override {
        if let Some((h, p)) = ov.rsplit_once(':') {
            vec![(h.to_string(), p.parse().unwrap_or(cfg.smtp_port))]
        } else {
            vec![(ov.clone(), cfg.smtp_port)]
        }
    } else {
        resolve_mx_hosts(&recipient_domain)
            .into_iter()
            .map(|h| (h, cfg.smtp_port))
            .collect()
    };

    if targets.is_empty() {
        handle_failure(db, cfg, job, SmtpSendOutcome::TempFail("No MX or A records found".into()));
        return;
    }

    let mut last_outcome = SmtpSendOutcome::TempFail("No targets attempted".into());
    for (host, port) in targets {
        last_outcome = send_smtp_message(
            &host,
            port,
            &cfg.hostname,
            &job.from_addr,
            &job.recipient,
            &signed_eml,
            cfg.enable_starttls,
        );
        match &last_outcome {
            SmtpSendOutcome::Delivered => {
                let _ = db.mark_queue_delivered(&job.id);
                return;
            }
            SmtpSendOutcome::PermFail(_) => break,
            SmtpSendOutcome::TempFail(_) => continue,
        }
    }

    handle_failure(db, cfg, job, last_outcome);
}

fn handle_failure(
    db: &EngineDb,
    cfg: &OutboundConfig,
    job: &crate::db::OutboundQueueJob,
    outcome: SmtpSendOutcome,
) {
    let next_attempts = job.attempts + 1;
    match outcome {
        SmtpSendOutcome::Delivered => {
            let _ = db.mark_queue_delivered(&job.id);
        }
        SmtpSendOutcome::PermFail(reason) => {
            let _ = db.mark_queue_dlq(&job.id, next_attempts, &reason);
            deliver_bounce(db, cfg, job, &reason);
        }
        SmtpSendOutcome::TempFail(reason) => {
            if next_attempts >= job.max_attempts {
                let _ = db.mark_queue_dlq(&job.id, next_attempts, &format!("Max retries exhausted: {reason}"));
                deliver_bounce(db, cfg, job, &reason);
            } else {
                let exp = 1u64.checked_shl((next_attempts - 1).min(8)).unwrap_or(256);
                let backoff = (cfg.base_backoff_secs * exp).min(3600);
                let _ = db.mark_queue_retry(&job.id, next_attempts, backoff, &reason);
            }
        }
    }
}

fn deliver_bounce(
    db: &EngineDb,
    cfg: &OutboundConfig,
    job: &crate::db::OutboundQueueJob,
    reason: &str,
) {
    let dsn_id = Uuid::new_v4().to_string();
    let dsn_subject = format!("Undelivered Mail Returned to Sender: {}", job.subject);
    let dsn_eml = format!(
        "From: MAILER-DAEMON@{host}\r\nTo: {to}\r\nSubject: {subj}\r\nDate: {date}\r\nMessage-ID: <dsn-{id}@{host}>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nThis is the PingMail delivery system at {host}.\r\n\r\nYour message could not be delivered to {rcpt}.\r\nTrace ID: {trace}\r\nReason: {reason}\r\n",
        host = cfg.hostname,
        to = job.from_addr,
        subj = dsn_subject,
        date = chrono::Utc::now().to_rfc2822(),
        id = dsn_id,
        rcpt = job.recipient,
        trace = job.trace_id,
        reason = reason,
    );
    if let Some((mb_id, dom_id)) = db.resolve_local_recipient(&job.from_addr) {
        let _ = db.deliver_local_message(
            &mb_id,
            &dom_id,
            "INBOX",
            &format!("MAILER-DAEMON@{}", cfg.hostname),
            &dsn_subject,
            &job.trace_id,
            dsn_eml.as_bytes(),
            "rust",
        );
    }
}

pub fn resolve_mx_hosts(domain: &str) -> Vec<String> {
    let resolver_res = Resolver::from_system_conf()
        .or_else(|_| Resolver::new(ResolverConfig::cloudflare(), ResolverOpts::default()));
    if let Ok(resolver) = resolver_res {
        if let Ok(lookup) = resolver.mx_lookup(domain) {
            let mut records: Vec<(u16, String)> = lookup
                .iter()
                .map(|mx| (mx.preference(), mx.exchange().to_utf8().trim_end_matches('.').to_string()))
                .filter(|(_, h)| !h.is_empty())
                .collect();
            records.sort_by_key(|(pref, _)| *pref);
            if !records.is_empty() {
                return records.into_iter().map(|(_, h)| h).collect();
            }
        }
    }
    vec![domain.to_string()]
}

pub fn sign_eml_with_dkim(
    raw_eml: &[u8],
    domain: &str,
    selector: &str,
    algorithm: &str,
    private_key_pem: &str,
) -> Option<Vec<u8>> {
    let eml_str = String::from_utf8_lossy(raw_eml).replace("\r\n", "\n");
    let (hdr_part, body_part) = eml_str.split_once("\n\n").unwrap_or((&eml_str, ""));
    let body_crlf = body_part.replace('\n', "\r\n");

    // Relaxed body canonicalization: trim trailing WSP per line, collapse WSP, strip trailing empty lines, ensure single CRLF
    let mut canon_lines: Vec<String> = body_crlf
        .split("\r\n")
        .map(|l| {
            let trimmed = l.trim_end_matches([' ', '\t']);
            let mut out = String::with_capacity(trimmed.len());
            let mut prev_ws = false;
            for ch in trimmed.chars() {
                if ch == ' ' || ch == '\t' {
                    if !prev_ws {
                        out.push(' ');
                        prev_ws = true;
                    }
                } else {
                    out.push(ch);
                    prev_ws = false;
                }
            }
            out
        })
        .collect();
    while canon_lines.last().map(|l| l.is_empty()).unwrap_or(false) {
        canon_lines.pop();
    }
    let canon_body = if canon_lines.is_empty() {
        "\r\n".to_string()
    } else {
        format!("{}\r\n", canon_lines.join("\r\n"))
    };
    let bh = B64.encode(Sha256::digest(canon_body.as_bytes()));

    let mut signed_headers = Vec::new();
    let mut header_lines_for_hash = Vec::new();
    for target in ["from", "to", "subject", "date", "message-id"] {
        if let Some(val) = extract_header_value(raw_eml, target) {
            signed_headers.push(target);
            header_lines_for_hash.push(format!("{target}:{val}\r\n"));
        }
    }
    if signed_headers.is_empty() {
        return None;
    }

    let alg_tag = if algorithm == "ed25519" { "ed25519-sha256" } else { "rsa-sha256" };
    let now_ts = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let dkim_prefix = format!(
        "v=1; a={alg_tag}; c=relaxed/relaxed; d={domain}; s={selector}; t={now_ts}; h={}; bh={bh}; b=",
        signed_headers.join(":")
    );
    let mut signing_input = header_lines_for_hash.join("");
    signing_input.push_str(&format!("dkim-signature:{dkim_prefix}"));

    let sig_b64 = if algorithm == "ed25519" {
        let key = ed25519_dalek::SigningKey::from_pkcs8_pem(private_key_pem).ok()?;
        let digest = Sha256::digest(signing_input.as_bytes());
        let sig = key.sign(&digest);
        B64.encode(sig.to_bytes())
    } else {
        let rsa_key = RsaPrivateKey::from_pkcs8_pem(private_key_pem).ok()?;
        let signing_key = RsaSigningKey::<Sha256>::new(rsa_key);
        let sig = signing_key.sign(signing_input.as_bytes());
        B64.encode(sig.to_bytes())
    };

    let full_dkim_header = format!("DKIM-Signature: {dkim_prefix}{sig_b64}\r\n");
    let hdr_crlf = hdr_part.replace('\n', "\r\n");
    let result = format!("{full_dkim_header}{hdr_crlf}\r\n\r\n{body_crlf}");
    Some(result.into_bytes())
}

trait SmtpIo: Read + Write {}
impl<T: Read + Write> SmtpIo for T {}

pub fn send_smtp_message(
    host: &str,
    port: u16,
    ehlo_host: &str,
    from: &str,
    to: &str,
    eml_bytes: &[u8],
    enable_starttls: bool,
) -> SmtpSendOutcome {
    let addr: SocketAddr = match (host, port).to_socket_addrs() {
        Ok(iter) => {
            let addrs: Vec<SocketAddr> = iter.collect();
            match addrs.iter().copied().find(|a| a.is_ipv4()).or_else(|| addrs.into_iter().next()) {
                Some(a) => a,
                None => return SmtpSendOutcome::TempFail(format!("Could not resolve {host}:{port}")),
            }
        }
        Err(e) => return SmtpSendOutcome::TempFail(format!("DNS resolve error for {host}: {e}")),
    };

    let stream = match TcpStream::connect_timeout(&addr, Duration::from_secs(10)) {
        Ok(s) => s,
        Err(e) => return SmtpSendOutcome::TempFail(format!("TCP connect to {host}:{port} failed: {e}")),
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let mut io: Box<dyn SmtpIo> = Box::new(stream);
    let greet = read_smtp_response(&mut *io);
    if greet.0 != 220 {
        return classify_smtp_error(greet.0, &greet.1);
    }

    if let Err(e) = write_line(&mut *io, &format!("EHLO {ehlo_host}")) {
        return SmtpSendOutcome::TempFail(e);
    }
    let ehlo = read_smtp_response(&mut *io);
    if ehlo.0 != 250 {
        return classify_smtp_error(ehlo.0, &ehlo.1);
    }

    if enable_starttls && ehlo.1.to_ascii_uppercase().contains("STARTTLS") {
        if let Err(e) = write_line(&mut *io, "STARTTLS") {
            return SmtpSendOutcome::TempFail(e);
        }
        let stls = read_smtp_response(&mut *io);
        if stls.0 == 220 {
            // Re-wrap raw TcpStream in TLS? Since `io` is boxed, reconnect or downcast is avoided by upgrading before boxing;
            // For clean upgrade, we handle plain->TLS by checking if we can upgrade via `ClientConnection` below.
            drop(io);
            return send_smtp_with_starttls(addr, host, ehlo_host, from, to, eml_bytes);
        }
    }

    finish_smtp_transaction(&mut *io, from, to, eml_bytes)
}

fn send_smtp_with_starttls(
    addr: SocketAddr,
    host: &str,
    ehlo_host: &str,
    from: &str,
    to: &str,
    eml_bytes: &[u8],
) -> SmtpSendOutcome {
    let stream = match TcpStream::connect_timeout(&addr, Duration::from_secs(10)) {
        Ok(s) => s,
        Err(e) => return SmtpSendOutcome::TempFail(format!("STARTTLS reconnect failed: {e}")),
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
    let mut plain = stream;

    let greet = read_smtp_response(&mut plain);
    if greet.0 != 220 {
        return classify_smtp_error(greet.0, &greet.1);
    }
    if let Err(e) = write_line(&mut plain, &format!("EHLO {ehlo_host}")) {
        return SmtpSendOutcome::TempFail(e);
    }
    let _ = read_smtp_response(&mut plain);
    if let Err(e) = write_line(&mut plain, "STARTTLS") {
        return SmtpSendOutcome::TempFail(e);
    }
    let stls = read_smtp_response(&mut plain);
    if stls.0 != 220 {
        return classify_smtp_error(stls.0, &stls.1);
    }

    let mut root_store = RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    #[allow(deprecated)]
    let config = Arc::new(
        ClientConfig::builder()
            .with_root_certificates(root_store)
            .with_no_client_auth(),
    );
    let server_name = match ServerName::try_from(host.to_string()) {
        Ok(s) => s,
        Err(_) => return SmtpSendOutcome::TempFail(format!("Invalid TLS server name: {host}")),
    };
    let tls_conn = match ClientConnection::new(config, server_name) {
        Ok(c) => c,
        Err(e) => return SmtpSendOutcome::TempFail(format!("TLS init failed: {e}")),
    };
    let mut tls_stream = StreamOwned::new(tls_conn, plain);
    if let Err(e) = write_line(&mut tls_stream, &format!("EHLO {ehlo_host}")) {
        return SmtpSendOutcome::TempFail(e);
    }
    let ehlo2 = read_smtp_response(&mut tls_stream);
    if ehlo2.0 != 250 {
        return classify_smtp_error(ehlo2.0, &ehlo2.1);
    }
    finish_smtp_transaction(&mut tls_stream, from, to, eml_bytes)
}

fn finish_smtp_transaction<S: Read + Write + ?Sized>(
    io: &mut S,
    from: &str,
    to: &str,
    eml_bytes: &[u8],
) -> SmtpSendOutcome {
    if let Err(e) = write_line(io, &format!("MAIL FROM:<{from}>")) {
        return SmtpSendOutcome::TempFail(e);
    }
    let mf = read_smtp_response(io);
    if mf.0 != 250 {
        return classify_smtp_error(mf.0, &mf.1);
    }

    if let Err(e) = write_line(io, &format!("RCPT TO:<{to}>")) {
        return SmtpSendOutcome::TempFail(e);
    }
    let rt = read_smtp_response(io);
    if rt.0 != 250 && rt.0 != 251 {
        return classify_smtp_error(rt.0, &rt.1);
    }

    if let Err(e) = write_line(io, "DATA") {
        return SmtpSendOutcome::TempFail(e);
    }
    let dt = read_smtp_response(io);
    if dt.0 != 354 {
        return classify_smtp_error(dt.0, &dt.1);
    }

    // Dot-stuffing per RFC 5321
    let mut stuffed = Vec::with_capacity(eml_bytes.len() + 64);
    let text = String::from_utf8_lossy(eml_bytes).replace("\r\n", "\n");
    for line in text.split('\n') {
        if line.starts_with('.') {
            stuffed.push(b'.');
        }
        stuffed.extend_from_slice(line.as_bytes());
        stuffed.extend_from_slice(b"\r\n");
    }
    stuffed.extend_from_slice(b".\r\n");

    if let Err(e) = io.write_all(&stuffed).and_then(|_| io.flush()) {
        return SmtpSendOutcome::TempFail(format!("SMTP DATA write failed: {e}"));
    }
    let done = read_smtp_response(io);
    let _ = write_line(io, "QUIT");
    if done.0 == 250 {
        SmtpSendOutcome::Delivered
    } else {
        classify_smtp_error(done.0, &done.1)
    }
}

fn write_line<W: Write + ?Sized>(w: &mut W, line: &str) -> Result<(), String> {
    w.write_all(line.as_bytes())
        .and_then(|_| w.write_all(b"\r\n"))
        .and_then(|_| w.flush())
        .map_err(|e| format!("SMTP write error: {e}"))
}

fn read_smtp_response<R: Read + ?Sized>(r: &mut R) -> (u16, String) {
    let mut reader = BufReader::new(r);
    let mut full = String::new();
    let mut code = 0u16;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                full.push_str(&line);
                if line.len() >= 4 {
                    if let Ok(c) = line[..3].parse::<u16>() {
                        code = c;
                    }
                    if line.as_bytes()[3] == b' ' {
                        break;
                    }
                } else {
                    break;
                }
            }
        }
    }
    (code, full.trim().to_string())
}

fn classify_smtp_error(code: u16, msg: &str) -> SmtpSendOutcome {
    if code >= 500 && code < 600 {
        SmtpSendOutcome::PermFail(format!("SMTP {code}: {msg}"))
    } else {
        SmtpSendOutcome::TempFail(format!("SMTP {code}: {msg}"))
    }
}
