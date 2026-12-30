use std::env;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Starts the private-network Internal Service API (:8080) for Control Plane <-> Data Plane calls.
pub fn serve(addr: &str, running: Arc<AtomicBool>) -> std::io::Result<()> {
    let listener = TcpListener::bind(addr)?;
    let secret = env::var("INTERNAL_API_SECRET").unwrap_or_default();

    for stream in listener.incoming() {
        if !running.load(Ordering::SeqCst) {
            break;
        }
        if let Ok(mut conn) = stream {
            let _ = handle_connection(&mut conn, &secret);
        }
    }
    Ok(())
}

fn handle_connection(stream: &mut TcpStream, expected_secret: &str) -> std::io::Result<()> {
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf)?;
    if n == 0 {
        return Ok(());
    }

    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    if method == "GET" && path == "/internal/health" {
        return write_json(stream, 200, r#"{"success":true,"service":"pingdart-mail-engine","status":"healthy"}"#);
    }

    if !is_authorized(&req, expected_secret) {
        return write_json(stream, 401, r#"{"success":false,"error":{"code":"UNAUTHORIZED","message":"Missing or invalid internal API secret"}}"#);
    }

    match (method, path) {
        ("GET", "/internal/queue/stats") => write_json(
            stream,
            200,
            r#"{"success":true,"data":{"pending":0,"delivering":0,"dlq":0}}"#,
        ),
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
