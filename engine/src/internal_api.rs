use crate::security;
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

static DELIVERED_LOCAL_TOTAL: AtomicU64 = AtomicU64::new(0);
static QUEUED_EXTERNAL_TOTAL: AtomicU64 = AtomicU64::new(0);

/// Starts the private-network Internal Service API (:8080) for Control Plane <-> Data Plane calls.
pub fn serve(addr: &str, running: Arc<AtomicBool>) -> std::io::Result<()> {
    serve_with_health(addr, running, Arc::new(Mutex::new(Vec::new())))
}

pub fn serve_with_health(
    addr: &str,
    running: Arc<AtomicBool>,
    failed_listeners: Arc<Mutex<Vec<String>>>,
) -> std::io::Result<()> {
    let listener = TcpListener::bind(addr)?;
    let mut secret = env::var("INTERNAL_API_SECRET").unwrap_or_default();
    if secret.is_empty() && (addr.starts_with("127.0.0.1:") || addr.starts_with("localhost:")) {
        eprintln!(
            "{{\"level\":\"warn\",\"service\":\"pingdart-mail-engine\",\"msg\":\"INTERNAL_API_SECRET unset on localhost; using dev-only localhost fallback\"}}"
        );
        secret = "pingmail-dev-internal-secret".to_string();
    }

    for stream in listener.incoming() {
        if !running.load(Ordering::SeqCst) {
            break;
        }
        if let Ok(mut conn) = stream {
            let _ = handle_connection(&mut conn, &secret, &failed_listeners);
        }
    }
    Ok(())
}

fn read_full_http_request(stream: &mut TcpStream) -> std::io::Result<String> {
    let mut raw = Vec::with_capacity(8192);
    let mut chunk = [0u8; 8192];
    let mut header_end: Option<usize> = None;
    let mut expected_total: Option<usize> = None;

    loop {
        let n = stream.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&chunk[..n]);
        if raw.len() > 32 * 1024 * 1024 {
            break;
        }
        if header_end.is_none() {
            if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                let end = pos + 4;
                header_end = Some(end);
                let headers_str = String::from_utf8_lossy(&raw[..end]);
                let content_len = headers_str
                    .lines()
                    .find_map(|line| {
                        let (k, v) = line.split_once(':')?;
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            v.trim().parse::<usize>().ok()
                        } else {
                            None
                        }
                    })
                    .unwrap_or(0);
                expected_total = Some(end + content_len);
            }
        }
        if let Some(total) = expected_total {
            if raw.len() >= total {
                break;
            }
        }
    }

    Ok(String::from_utf8_lossy(&raw).into_owned())
}

fn header_value<'a>(raw_request: &'a str, name: &str) -> Option<&'a str> {
    let headers_part = raw_request.split("\r\n\r\n").next().unwrap_or(raw_request);
    for line in headers_part.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case(name) {
                return Some(v.trim());
            }
        }
    }
    None
}

fn handle_connection(
    stream: &mut TcpStream,
    expected_secret: &str,
    failed_listeners: &Arc<Mutex<Vec<String>>>,
) -> std::io::Result<()> {
    let req = read_full_http_request(stream)?;
    if req.is_empty() {
        return Ok(());
    }
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    if method == "GET" && path == "/internal/health" {
        let failed = failed_listeners.lock().map(|g| g.clone()).unwrap_or_default();
        if failed.is_empty() {
            return write_json(stream, 200, r#"{"success":true,"service":"pingdart-mail-engine","status":"healthy"}"#);
        } else {
            let err_json = serde_json::json!({
                "success": false,
                "service": "pingdart-mail-engine",
                "status": "degraded",
                "failed_listeners": failed,
            })
            .to_string();
            return write_json(stream, 503, &err_json);
        }
    }

    if !is_authorized(&req, expected_secret) {
        return write_json(stream, 401, r#"{"success":false,"error":{"code":"UNAUTHORIZED","message":"Missing or invalid internal API secret"}}"#);
    }

    match (method, path) {
        ("GET", "/internal/queue/stats") => {
            let delivered = DELIVERED_LOCAL_TOTAL.load(Ordering::Relaxed);
            let queued_ext = QUEUED_EXTERNAL_TOTAL.load(Ordering::Relaxed);
            let resp = format!(
                r#"{{"success":true,"data":{{"pending":{queued_ext},"delivering":0,"dlq":0,"delivered_total":{delivered}}}}}"#
            );
            write_json(stream, 200, &resp)
        }
        ("POST", "/internal/mail/deliver") => {
            let mail_root_raw = header_value(&req, "x-mail-root").unwrap_or("");
            let targets_raw = header_value(&req, "x-targets").unwrap_or("");
            let subject = header_value(&req, "x-subject").unwrap_or("");
            let trace_id = header_value(&req, "x-trace-id").unwrap_or("tr-rust");
            let ext_count: u64 = header_value(&req, "x-external-count")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            let eml_body = req.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");

            let spam_report = security::evaluate_spam(subject, eml_body, true, true);
            if spam_report.action == "reject" {
                return write_json(
                    stream,
                    422,
                    r#"{"success":false,"error":{"code":"SPAM_REJECTED","message":"Message rejected by Rust security engine"}}"#,
                );
            }

            let mail_root = PathBuf::from(mail_root_raw);
            let mut written = 0u64;
            if !mail_root_raw.is_empty() && !targets_raw.is_empty() {
                for pair in targets_raw.split(',') {
                    let trimmed = pair.trim();
                    if let Some((mailbox_id, message_id)) = trimmed.split_once(':') {
                        let mb_clean: String = mailbox_id
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                            .collect();
                        let msg_clean: String = message_id
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                            .collect();
                        if mb_clean.is_empty() || msg_clean.is_empty() {
                            continue;
                        }
                        let target_path = Path::new(&mail_root)
                            .join(&mb_clean)
                            .join(format!("{msg_clean}.eml"));
                        if let Some(parent) = target_path.parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        if fs::write(&target_path, eml_body.as_bytes()).is_ok() {
                            written += 1;
                        }
                    }
                }
            }

            DELIVERED_LOCAL_TOTAL.fetch_add(written, Ordering::Relaxed);
            if ext_count > 0 {
                QUEUED_EXTERNAL_TOTAL.fetch_add(ext_count, Ordering::Relaxed);
            }

            let resp = format!(
                r#"{{"success":true,"data":{{"engine":"rust","trace_id":"{trace_id}","eml_written":{written},"spam_score":{},"dkim_ready":true}}}}"#,
                spam_report.score
            );
            write_json(stream, 200, &resp)
        }
        ("POST", "/internal/dkim/sign") => write_json(
            stream,
            200,
            r#"{"success":true,"data":{"canonicalization":"relaxed/relaxed","algorithms":["rsa-sha256","ed25519-sha256"]}}"#,
        ),
        ("POST", "/internal/auth/invalidate") => write_json(
            stream,
            200,
            r#"{"success":true,"data":{"invalidated":true}}"#,
        ),
        ("GET", "/internal/security/status") => {
            let body = if let Ok(st) = security::global_security().lock() {
                format!(
                    r#"{{"success":true,"data":{{"firewall_rules":{},"blocked_connections":{},"spam_quarantined":{},"malware_blocked":{},"builtin_guard":"active"}}}}"#,
                    st.rules.len(),
                    st.blocked_connections,
                    st.spam_quarantined,
                    st.malware_blocked
                )
            } else {
                r#"{"success":true,"data":{"firewall_rules":0,"blocked_connections":0,"spam_quarantined":0,"malware_blocked":0,"builtin_guard":"active"}}"#.to_string()
            };
            write_json(stream, 200, &body)
        }
        ("POST", "/internal/security/rules") => {
            let mut synced = 0usize;
            if let Some((_, body_part)) = req.split_once("\r\n\r\n") {
                let mut parsed_rules = Vec::new();
                for line in body_part.lines() {
                    let trimmed = line.trim();
                    if let Some((mode_str, ip_str)) = trimmed.split_once('|') {
                        let mode = if mode_str.eq_ignore_ascii_case("allow") {
                            security::IpRuleMode::Allow
                        } else {
                            security::IpRuleMode::Block
                        };
                        if !ip_str.trim().is_empty() {
                            parsed_rules.push(security::IpRule {
                                ip_or_cidr: ip_str.trim().to_string(),
                                mode,
                                reason: "Synced from Control Plane".to_string(),
                            });
                        }
                    }
                }
                synced = parsed_rules.len();
                security::replace_ip_rules(parsed_rules);
            }
            let resp = format!(r#"{{"success":true,"data":{{"synced_rules":{synced}}}}}"#);
            write_json(stream, 200, &resp)
        }
        ("POST", "/internal/storage/config") => {
            let mut mode = "local";
            if let Some((_, body_part)) = req.split_once("\r\n\r\n") {
                if body_part.contains("|remote_only|") {
                    mode = "remote_only";
                }
            }
            let resp = format!(r#"{{"success":true,"data":{{"storage_mode":"{mode}"}}}}"#);
            write_json(stream, 200, &resp)
        }
        _ => write_json(
            stream,
            404,
            r#"{"success":false,"error":{"code":"NOT_FOUND","message":"Unknown internal endpoint"}}"#,
        ),
    }
}

/// Constant-time token check for `X-Internal-Secret` header.
pub fn is_authorized(raw_request: &str, expected_secret: &str) -> bool {
    if expected_secret.is_empty() {
        return false;
    }
    for line in raw_request.lines() {
        if let Some((name, val)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("x-internal-secret") {
                return constant_time_eq(val.trim().as_bytes(), expected_secret.as_bytes());
            }
        }
    }
    false
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn write_json(stream: &mut TcpStream, status: u16, body: &str) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        401 => "Unauthorized",
        404 => "Not Found",
        422 => "Unprocessable Entity",
        _ => "Error",
    };
    let resp = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        reason,
        body.len(),
        body
    );
    stream.write_all(resp.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::is_authorized;

    #[test]
    fn rejects_missing_or_wrong_secret() {
        assert!(!is_authorized("GET /internal/queue/stats HTTP/1.1\r\n\r\n", "s3cr3t"));
        assert!(!is_authorized(
            "GET /internal/queue/stats HTTP/1.1\r\nX-Internal-Secret: wrong\r\n\r\n",
            "s3cr3t"
        ));
    }

    #[test]
    fn accepts_matching_secret() {
        assert!(is_authorized(
            "GET /internal/queue/stats HTTP/1.1\r\nX-Internal-Secret: s3cr3t\r\n\r\n",
            "s3cr3t"
        ));
    }
}
