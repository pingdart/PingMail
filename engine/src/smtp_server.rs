use crate::db::{extract_header_value, AuthMailbox, EngineDb};
use crate::security;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use rustls::{ServerConfig, ServerConnection, StreamOwned};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;
use uuid::Uuid;

const MAX_SMTP_BYTES: usize = 25 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SmtpMode {
    Inbound,
    SubmissionStartTls,
    SubmissionImplicitTls,
}

pub fn spawn_smtp_listener(
    name: &'static str,
    addr: String,
    mode: SmtpMode,
    hostname: String,
    db: EngineDb,
    tls: Option<Arc<ServerConfig>>,
    running: Arc<AtomicBool>,
    failed_listeners: Arc<std::sync::Mutex<Vec<String>>>,
) {
    if mode == SmtpMode::SubmissionImplicitTls && tls.is_none() {
        eprintln!(
            "{{\"level\":\"warn\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"msg\":\"TLS cert/key not configured; implicit TLS listener on {addr} not started\"}}"
        );
        return;
    }

    let listener = match TcpListener::bind(&addr) {
        Ok(l) => {
            println!(
                "{{\"level\":\"info\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"addr\":\"{addr}\",\"msg\":\"SMTP listener bound\"}}"
            );
            l
        }
        Err(e) => {
            eprintln!(
                "{{\"level\":\"error\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"addr\":\"{addr}\",\"error\":\"{e}\"}}"
            );
            if let Ok(mut g) = failed_listeners.lock() {
                g.push(format!("{name} ({addr}): {e}"));
            }
            return;
        }
    };

    thread::spawn(move || {
        for incoming in listener.incoming() {
            if !running.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = incoming else { continue; };
            let db_c = db.clone();
            let host_c = hostname.clone();
            let tls_c = tls.clone();
            thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
                let peer_ip = stream
                    .peer_addr()
                    .map(|a| a.ip().to_string())
                    .unwrap_or_else(|_| "unknown".to_string());

                if security::is_ip_blocked(&peer_ip) {
                    return;
                }

                if mode == SmtpMode::SubmissionImplicitTls {
                    if let Some(cfg) = tls_c {
                        if let Ok(conn) = ServerConnection::new(cfg) {
                            let mut tls_stream = StreamOwned::new(conn, stream);
                            handle_smtp_session(&mut tls_stream, mode, &host_c, &peer_ip, &db_c, None);
                        }
                    }
                } else {
                    handle_smtp_plain(stream, mode, &host_c, &peer_ip, &db_c, tls_c);
                }
            });
        }
    });
}

fn handle_smtp_plain(
    mut stream: TcpStream,
    mode: SmtpMode,
    hostname: &str,
    peer_ip: &str,
    db: &EngineDb,
    tls: Option<Arc<ServerConfig>>,
) {
    let upgrade_tls = handle_smtp_session(&mut stream, mode, hostname, peer_ip, db, tls.as_ref());
    if upgrade_tls {
        if let Some(cfg) = tls {
            if let Ok(conn) = ServerConnection::new(cfg) {
                let mut tls_stream = StreamOwned::new(conn, stream);
                handle_smtp_session_inner(&mut tls_stream, mode, hostname, db, false, false);
            }
        }
    }
}

fn handle_smtp_session<S: Read + Write>(
    stream: &mut S,
    mode: SmtpMode,
    hostname: &str,
    _peer_ip: &str,
    db: &EngineDb,
    tls: Option<&Arc<ServerConfig>>,
) -> bool {
    handle_smtp_session_inner(stream, mode, hostname, db, true, tls.is_some())
}

fn handle_smtp_session_inner<S: Read + Write>(
    stream: &mut S,
    mode: SmtpMode,
    hostname: &str,
    db: &EngineDb,
    send_greeting: bool,
    starttls_available: bool,
) -> bool {
    if send_greeting {
        let _ = write_smtp(stream, &format!("220 {hostname} ESMTP PingMail"));
    }
    let mut reader = BufReader::new(stream);
    let mut authed: Option<AuthMailbox> = None;
    let mut mail_from: Option<String> = None;
    let mut recipients: Vec<(String, Option<(String, String)>)> = Vec::new();
    let mut reading_data = false;
    let mut data_buf: Vec<u8> = Vec::new();

    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => return false,
            Ok(_) => {}
        }

        if reading_data {
            let trimmed_end = line.trim_end_matches(['\r', '\n']);
            if trimmed_end == "." {
                reading_data = false;
                let resp = process_smtp_data(
                    mode,
                    hostname,
                    db,
                    authed.as_ref(),
                    mail_from.as_deref().unwrap_or(""),
                    &recipients,
                    &data_buf,
                );
                let _ = write_smtp(reader.get_mut(), &resp);
                mail_from = None;
                recipients.clear();
                data_buf.clear();
                continue;
            }
            let unstuffed = trimmed_end.strip_prefix('.').unwrap_or(trimmed_end);
            if data_buf.len() + unstuffed.len() + 2 > MAX_SMTP_BYTES {
                reading_data = false;
                data_buf.clear();
                let _ = write_smtp(reader.get_mut(), "552 5.3.4 Message size exceeds fixed maximum");
                continue;
            }
            data_buf.extend_from_slice(unstuffed.as_bytes());
            data_buf.extend_from_slice(b"\r\n");
            continue;
        }

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let upper = trimmed.to_ascii_uppercase();

        if upper.starts_with("EHLO ") || upper == "EHLO" {
            let mut caps = vec![
                format!("250-{hostname}"),
                format!("250-SIZE {MAX_SMTP_BYTES}"),
            ];
            if starttls_available && mode != SmtpMode::SubmissionImplicitTls {
                caps.push("250-STARTTLS".to_string());
            }
            if mode != SmtpMode::Inbound {
                caps.push("250-AUTH PLAIN LOGIN".to_string());
            }
            caps.push("250 8BITMIME".to_string());
            for c in caps {
                let _ = write_smtp(reader.get_mut(), &c);
            }
        } else if upper.starts_with("HELO ") || upper == "HELO" {
            let _ = write_smtp(reader.get_mut(), &format!("250 {hostname}"));
        } else if upper == "STARTTLS" && starttls_available {
            let _ = write_smtp(reader.get_mut(), "220 2.0.0 Ready to start TLS");
            return true;
        } else if upper.starts_with("AUTH PLAIN") && mode != SmtpMode::Inbound {
            let b64_arg = trimmed[10..].trim();
            let b64_str = if b64_arg.is_empty() {
                let _ = write_smtp(reader.get_mut(), "334 ");
                let mut next = String::new();
                if reader.read_line(&mut next).unwrap_or(0) == 0 {
                    return false;
                }
                next.trim().to_string()
            } else {
                b64_arg.to_string()
            };
            if let Some(mb) = verify_auth_plain(db, &b64_str) {
                authed = Some(mb);
                let _ = write_smtp(reader.get_mut(), "235 2.7.0 Authentication successful");
            } else {
                let _ = write_smtp(reader.get_mut(), "535 5.7.8 Authentication credentials invalid");
            }
        } else if upper.starts_with("AUTH LOGIN") && mode != SmtpMode::Inbound {
            let _ = write_smtp(reader.get_mut(), "334 VXNlcm5hbWU6"); // Username:
            let mut u_line = String::new();
            if reader.read_line(&mut u_line).unwrap_or(0) == 0 {
                return false;
            }
            let _ = write_smtp(reader.get_mut(), "334 UGFzc3dvcmQ6"); // Password:
            let mut p_line = String::new();
            if reader.read_line(&mut p_line).unwrap_or(0) == 0 {
                return false;
            }
            let user = B64
                .decode(u_line.trim())
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
                .unwrap_or_default();
            let pass = B64
                .decode(p_line.trim())
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
                .unwrap_or_default();
            if let Some(mb) = db.verify_mailbox_credentials(&user, &pass) {
                authed = Some(mb);
                let _ = write_smtp(reader.get_mut(), "235 2.7.0 Authentication successful");
            } else {
                let _ = write_smtp(reader.get_mut(), "535 5.7.8 Authentication credentials invalid");
            }
        } else if upper.starts_with("MAIL FROM:") {
            if mode != SmtpMode::Inbound && authed.is_none() {
                let _ = write_smtp(reader.get_mut(), "530 5.7.0 Authentication required");
                continue;
            }
            let addr = extract_angle_addr(&trimmed[10..]);
            if let Some(ref mb) = authed {
                if !addr.eq_ignore_ascii_case(&mb.email) {
                    let _ = write_smtp(reader.get_mut(), "553 5.7.1 Sender address not owned by authenticated user");
                    continue;
                }
            }
            mail_from = Some(addr);
            recipients.clear();
            let _ = write_smtp(reader.get_mut(), "250 2.1.0 Ok");
        } else if upper.starts_with("RCPT TO:") {
            if mail_from.is_none() {
                let _ = write_smtp(reader.get_mut(), "503 5.5.1 Need MAIL command");
                continue;
            }
            if mode != SmtpMode::Inbound && authed.is_none() {
                let _ = write_smtp(reader.get_mut(), "530 5.7.0 Authentication required");
                continue;
            }
            let rcpt = extract_angle_addr(&trimmed[8..]);
            let domain = rcpt.split('@').nth(1).unwrap_or("").to_lowercase();
            if domain.is_empty() {
                let _ = write_smtp(reader.get_mut(), "550 5.1.1 Invalid recipient address");
                continue;
            }
            let local = db.resolve_local_recipient(&rcpt);
            if mode == SmtpMode::Inbound {
                if !db.is_local_domain(&domain) {
                    let _ = write_smtp(reader.get_mut(), "550 5.7.1 Relaying denied");
                    continue;
                }
                if local.is_none() {
                    let _ = write_smtp(reader.get_mut(), "550 5.1.1 User unknown");
                    continue;
                }
            }
            recipients.push((rcpt, local));
            let _ = write_smtp(reader.get_mut(), "250 2.1.5 Ok");
        } else if upper == "DATA" {
            if recipients.is_empty() {
                let _ = write_smtp(reader.get_mut(), "503 5.5.1 Need RCPT command");
                continue;
            }
            reading_data = true;
            data_buf.clear();
            let _ = write_smtp(reader.get_mut(), "354 End data with <CR><LF>.<CR><LF>");
        } else if upper == "RSET" {
            mail_from = None;
            recipients.clear();
            data_buf.clear();
            let _ = write_smtp(reader.get_mut(), "250 2.0.0 Ok");
        } else if upper == "NOOP" {
            let _ = write_smtp(reader.get_mut(), "250 2.0.0 Ok");
        } else if upper == "QUIT" {
            let _ = write_smtp(reader.get_mut(), &format!("221 2.0.0 {hostname} closing"));
            return false;
        } else {
            let _ = write_smtp(reader.get_mut(), "502 5.5.2 Command not recognized");
        }
    }
}

fn process_smtp_data(
    mode: SmtpMode,
    _hostname: &str,
    db: &EngineDb,
    authed: Option<&AuthMailbox>,
    from_addr: &str,
    recipients: &[(String, Option<(String, String)>)],
    raw_eml: &[u8],
) -> String {
    let subject = extract_header_value(raw_eml, "subject").unwrap_or_default();
    let body_text = String::from_utf8_lossy(raw_eml);
    let spam = security::evaluate_spam(&subject, &body_text, true, true);
    if spam.action == "reject" {
        return "554 5.7.1 Message rejected by spam/security policy".to_string();
    }

    let trace_id = format!("tr-{}", &Uuid::new_v4().to_string()[..12]);
    let engine_label = if mode == SmtpMode::Inbound {
        "smtp-inbound"
    } else {
        "smtp-submission"
    };

    for (rcpt, local_opt) in recipients {
        if let Some((mb_id, dom_id)) = local_opt {
            if let Err(err) = db.deliver_local_message(
                mb_id,
                dom_id,
                "INBOX",
                from_addr,
                &subject,
                &trace_id,
                raw_eml,
                engine_label,
            ) {
                if err == "QUOTA_EXCEEDED" {
                    return "552 5.2.2 Mailbox quota exceeded".to_string();
                }
                return "451 4.3.0 Temporary local delivery failure".to_string();
            }
        } else if let Some(sender) = authed {
            if let Err(e) = db.enqueue_external_message(
                &sender.id,
                &sender.domain_id,
                &sender.email,
                rcpt,
                &subject,
                &trace_id,
                raw_eml,
                engine_label,
            ) {
                return format!("451 4.3.0 Queue error: {e}");
            }
        } else {
            return "550 5.7.1 Relaying denied".to_string();
        }
    }

    format!("250 2.0.0 Ok: queued/delivered (trace {trace_id})")
}

fn verify_auth_plain(db: &EngineDb, b64_str: &str) -> Option<AuthMailbox> {
    let raw = B64.decode(b64_str).ok()?;
    let parts: Vec<&[u8]> = raw.split(|b| *b == 0).collect();
    if parts.len() < 3 {
        return None;
    }
    let user = String::from_utf8(parts[1].to_vec()).ok()?;
    let pass = String::from_utf8(parts[2].to_vec()).ok()?;
    db.verify_mailbox_credentials(&user, &pass)
}

fn extract_angle_addr(raw: &str) -> String {
    let s = raw.trim();
    if let (Some(start), Some(end)) = (s.find('<'), s.find('>')) {
        if end > start {
            return s[start + 1..end].trim().to_lowercase();
        }
    }
    s.split_whitespace().next().unwrap_or("").trim().to_lowercase()
}

fn write_smtp<W: Write>(w: &mut W, line: &str) -> std::io::Result<()> {
    w.write_all(line.as_bytes())?;
    w.write_all(b"\r\n")?;
    w.flush()
}
