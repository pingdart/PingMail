use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DkimAlgorithm {
    Rsa2048,
    Ed25519,
}

impl DkimAlgorithm {
    pub fn dkim_alg_tag(self) -> &'static str {
        match self {
            Self::Rsa2048 => "rsa-sha256",
            Self::Ed25519 => "ed25519-sha256",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyLifecycleState {
    Active,
    Retired,
}

#[derive(Debug, Clone)]
pub struct SigningKey {
    pub domain: String,
    pub selector: String,
    pub algorithm: DkimAlgorithm,
    pub state: KeyLifecycleState,
    pub private_key_pem: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DkimError {
    MissingKey,
    RetiredKey,
    InvalidMessage,
    CryptoFailure(&'static str),
}

/// RFC 6376 Section 3.4.4 relaxed body canonicalization.
pub fn canonicalize_body_relaxed(body: &str) -> String {
    let normalized = body.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = normalized
        .split('\n')
        .map(|line| {
            let trimmed_end = line.trim_end_matches(|c| c == ' ' || c == '\t');
            let mut out = String::with_capacity(trimmed_end.len());
            let mut prev_ws = false;
            for ch in trimmed_end.chars() {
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

    while lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }

    if lines.is_empty() {
        return "\r\n".to_string();
    }
    let mut result = lines.join("\r\n");
    result.push_str("\r\n");
    result
}

/// RFC 6376 Section 3.4.2 relaxed header canonicalization.
pub fn canonicalize_header_relaxed(name: &str, value: &str) -> String {
    let unfolded = value.replace("\r\n", " ").replace(['\r', '\n'], " ");
    let mut collapsed = String::with_capacity(unfolded.len());
    let mut prev_ws = false;
    for ch in unfolded.trim().chars() {
        if ch == ' ' || ch == '\t' {
            if !prev_ws {
                collapsed.push(' ');
                prev_ws = true;
            }
        } else {
            collapsed.push(ch);
            prev_ws = false;
        }
    }
    format!("{}:{}", name.trim().to_ascii_lowercase(), collapsed)
}

fn temp_file_path(prefix: &str) -> PathBuf {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("pingdart_{}_{}_{}.tmp", prefix, std::process::id(), seq))
}

fn sha256_base64(data: &[u8]) -> Result<String, DkimError> {
    let mut child = Command::new("openssl")
        .args(["dgst", "-sha256", "-binary"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| DkimError::CryptoFailure("openssl spawn failed"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(data)
            .map_err(|_| DkimError::CryptoFailure("openssl stdin failed"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|_| DkimError::CryptoFailure("openssl wait failed"))?;
    if !out.status.success() {
        return Err(DkimError::CryptoFailure("sha256 failed"));
    }
    Ok(base64_encode(&out.stdout))
}

fn sign_bytes(alg: DkimAlgorithm, pem: &str, payload: &[u8]) -> Result<String, DkimError> {
    let key_path = temp_file_path("dkim_key");
    let data_path = temp_file_path("dkim_data");
    fs::write(&key_path, pem.as_bytes()).map_err(|_| DkimError::CryptoFailure("key write failed"))?;
    fs::write(&data_path, payload).map_err(|_| DkimError::CryptoFailure("data write failed"))?;

    let output = match alg {
        DkimAlgorithm::Rsa2048 => Command::new("openssl")
            .arg("dgst")
            .arg("-sha256")
            .arg("-sign")
            .arg(&key_path)
            .arg(&data_path)
            .output(),
        DkimAlgorithm::Ed25519 => Command::new("openssl")
            .arg("pkeyutl")
            .arg("-sign")
            .arg("-rawin")
            .arg("-inkey")
            .arg(&key_path)
            .arg("-in")
            .arg(&data_path)
            .output(),
    };

    let _ = fs::remove_file(&key_path);
    let _ = fs::remove_file(&data_path);

    let out = output.map_err(|_| DkimError::CryptoFailure("openssl sign failed"))?;
    if !out.status.success() {
        return Err(DkimError::CryptoFailure("signing rejected"));
    }
    Ok(base64_encode(&out.stdout))
}

#[allow(dead_code)]
pub fn verify_bytes(
    alg: DkimAlgorithm,
    public_pem: &str,
    payload: &[u8],
    sig_b64: &str,
) -> Result<bool, DkimError> {
    let sig_bytes = base64_decode(sig_b64).ok_or(DkimError::CryptoFailure("invalid b64"))?;
    let pub_path = temp_file_path("dkim_pub");
    let data_path = temp_file_path("dkim_vdata");
    let sig_path = temp_file_path("dkim_vsig");

    fs::write(&pub_path, public_pem.as_bytes())
        .map_err(|_| DkimError::CryptoFailure("pub write failed"))?;
    fs::write(&data_path, payload)
        .map_err(|_| DkimError::CryptoFailure("vdata write failed"))?;
    fs::write(&sig_path, &sig_bytes)
        .map_err(|_| DkimError::CryptoFailure("vsig write failed"))?;

    let output = match alg {
        DkimAlgorithm::Rsa2048 => Command::new("openssl")
            .arg("dgst")
            .arg("-sha256")
            .arg("-verify")
            .arg(&pub_path)
            .arg("-signature")
            .arg(&sig_path)
            .arg(&data_path)
            .output(),
        DkimAlgorithm::Ed25519 => Command::new("openssl")
            .arg("pkeyutl")
            .arg("-verify")
            .arg("-pubin")
            .arg("-rawin")
            .arg("-inkey")
            .arg(&pub_path)
            .arg("-sigfile")
            .arg(&sig_path)
            .arg("-in")
            .arg(&data_path)
            .output(),
    };

    let _ = fs::remove_file(&pub_path);
    let _ = fs::remove_file(&data_path);
    let _ = fs::remove_file(&sig_path);

    let out = output.map_err(|_| DkimError::CryptoFailure("openssl verify failed"))?;
    Ok(out.status.success())
}

/// Signs an RFC 5322 message (`headers\r\n\r\nbody`) and returns the `DKIM-Signature` header.
pub fn sign_message(key: Option<&SigningKey>, raw_message: &str) -> Result<String, DkimError> {
    let key = key.ok_or(DkimError::MissingKey)?;
    if key.state == KeyLifecycleState::Retired {
        return Err(DkimError::RetiredKey);
    }

    let (raw_headers, raw_body) = raw_message
        .split_once("\r\n\r\n")
        .or_else(|| raw_message.split_once("\n\n"))
        .ok_or(DkimError::InvalidMessage)?;

    let canon_body = canonicalize_body_relaxed(raw_body);
    let bh = sha256_base64(canon_body.as_bytes())?;

    let mut signed_header_names = Vec::new();
    let mut canon_headers = Vec::new();
    for line in raw_headers.lines() {
        if let Some((name, val)) = line.split_once(':') {
            let lower = name.trim().to_ascii_lowercase();
            if matches!(lower.as_str(), "from" | "to" | "subject" | "date" | "message-id") {
                signed_header_names.push(lower.clone());
                canon_headers.push(canonicalize_header_relaxed(&lower, val));
            }
        }
    }

    if signed_header_names.is_empty() {
        return Err(DkimError::InvalidMessage);
    }

    let h_tag = signed_header_names.join(":");
    let unsigned_dkim = format!(
        "v=1; a={}; c=relaxed/relaxed; d={}; s={}; bh={}; h={}; b=",
        key.algorithm.dkim_alg_tag(),
        key.domain,
        key.selector,
        bh,
        h_tag
    );

    let mut signing_input = canon_headers.join("\r\n");
    signing_input.push_str("\r\n");
    signing_input.push_str(&canonicalize_header_relaxed("dkim-signature", &unsigned_dkim));

    let b_sig = sign_bytes(key.algorithm, &key.private_key_pem, signing_input.as_bytes())?;
    Ok(format!("DKIM-Signature: {}{}", unsigned_dkim, b_sig))
}

#[allow(dead_code)]
pub fn verify_signed_message(
    alg: DkimAlgorithm,
    public_pem: &str,
    dkim_header: &str,
    raw_message: &str,
) -> Result<bool, DkimError> {
    let (raw_headers, raw_body) = raw_message
        .split_once("\r\n\r\n")
        .or_else(|| raw_message.split_once("\n\n"))
        .ok_or(DkimError::InvalidMessage)?;

    let header_val = dkim_header
        .strip_prefix("DKIM-Signature:")
        .unwrap_or(dkim_header)
        .trim();

    let bh_expected = extract_tag(header_val, "bh").ok_or(DkimError::InvalidMessage)?;
    let b_sig = extract_tag(header_val, "b").ok_or(DkimError::InvalidMessage)?;
    let h_list = extract_tag(header_val, "h").ok_or(DkimError::InvalidMessage)?;

    let canon_body = canonicalize_body_relaxed(raw_body);
    let bh_actual = sha256_base64(canon_body.as_bytes())?;
    if bh_actual != bh_expected {
        return Ok(false);
    }

    let mut canon_headers = Vec::new();
    for target in h_list.split(':') {
        for line in raw_headers.lines() {
            if let Some((name, val)) = line.split_once(':') {
                if name.trim().eq_ignore_ascii_case(target) {
                    canon_headers.push(canonicalize_header_relaxed(target, val));
                    break;
                }
            }
        }
    }

    let b_prefix = format!("b={}", b_sig);
    let unsigned_dkim = header_val.replace(&b_prefix, "b=");
    let mut signing_input = canon_headers.join("\r\n");
    signing_input.push_str("\r\n");
    signing_input.push_str(&canonicalize_header_relaxed("dkim-signature", &unsigned_dkim));

    verify_bytes(alg, public_pem, signing_input.as_bytes(), b_sig)
}

#[allow(dead_code)]
fn extract_tag<'a>(header_val: &'a str, tag: &str) -> Option<&'a str> {
    let prefix = format!("{}=", tag);
    for part in header_val.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&prefix) {
            return Some(val.trim());
        }
    }
    None
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[(n >> 18) & 63] as char);
        out.push(TABLE[(n >> 12) & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n & 63] as char } else { '=' });
    }
    out
}

#[allow(dead_code)]
fn base64_decode(input: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = if chunk[2] == b'=' { 0 } else { val(chunk[2])? };
        let d = if chunk[3] == b'=' { 0 } else { val(chunk[3])? };
        let n = (a << 18) | (b << 12) | (c << 6) | d;
        out.push(((n >> 16) & 0xff) as u8);
        if chunk[2] != b'=' {
            out.push(((n >> 8) & 0xff) as u8);
        }
        if chunk[3] != b'=' {
            out.push((n & 0xff) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gen_keypair(alg: DkimAlgorithm) -> (String, String) {
        let priv_path = temp_file_path("test_priv");
        let pub_path = temp_file_path("test_pub");
        match alg {
            DkimAlgorithm::Rsa2048 => {
                Command::new("openssl")
                    .args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out"])
                    .arg(&priv_path)
                    .output()
                    .unwrap();
            }
            DkimAlgorithm::Ed25519 => {
                Command::new("openssl")
                    .args(["genpkey", "-algorithm", "Ed25519", "-out"])
                    .arg(&priv_path)
                    .output()
                    .unwrap();
            }
        }
        Command::new("openssl")
            .args(["pkey", "-in"])
            .arg(&priv_path)
            .arg("-pubout")
            .arg("-out")
            .arg(&pub_path)
            .output()
            .unwrap();
        let priv_pem = fs::read_to_string(&priv_path).unwrap();
        let pub_pem = fs::read_to_string(&pub_path).unwrap();
        let _ = fs::remove_file(&priv_path);
        let _ = fs::remove_file(&pub_path);
        (priv_pem, pub_pem)
    }

    #[test]
    fn rsa_and_ed25519_sign_verify_and_detect_tampering() {
        let msg = "From: alice@company.com\r\nTo: bob@example.org\r\nSubject: Hello\r\n\r\nTest body.\r\n";

        for (alg, sel) in [(DkimAlgorithm::Rsa2048, "default"), (DkimAlgorithm::Ed25519, "ed1")] {
            let (priv_pem, pub_pem) = gen_keypair(alg);
            let key = SigningKey {
                domain: "company.com".into(),
                selector: sel.into(),
                algorithm: alg,
                state: KeyLifecycleState::Active,
                private_key_pem: priv_pem,
            };

            let dkim_hdr = sign_message(Some(&key), msg).expect("sign");
            assert!(verify_signed_message(alg, &pub_pem, &dkim_hdr, msg).unwrap());

            let tampered = msg.replace("Test body.", "Tampered body.");
            assert!(!verify_signed_message(alg, &pub_pem, &dkim_hdr, &tampered).unwrap());
        }
    }

    #[test]
    fn handles_missing_retired_and_rotated_selectors() {
        let msg = "From: a@company.com\r\nTo: b@example.org\r\nSubject: S\r\n\r\nHi\r\n";
        assert_eq!(sign_message(None, msg), Err(DkimError::MissingKey));

        let (priv_old, pub_old) = gen_keypair(DkimAlgorithm::Rsa2048);
        let retired = SigningKey {
            domain: "company.com".into(),
            selector: "old".into(),
            algorithm: DkimAlgorithm::Rsa2048,
            state: KeyLifecycleState::Retired,
            private_key_pem: priv_old.clone(),
        };
        assert_eq!(sign_message(Some(&retired), msg), Err(DkimError::RetiredKey));

        // Rotation overlap: old still Active + new Active both sign & verify cleanly.
        let (priv_new, pub_new) = gen_keypair(DkimAlgorithm::Rsa2048);
        let old_active = SigningKey { state: KeyLifecycleState::Active, ..retired };
        let new_active = SigningKey {
            domain: "company.com".into(),
            selector: "new".into(),
            algorithm: DkimAlgorithm::Rsa2048,
            state: KeyLifecycleState::Active,
            private_key_pem: priv_new,
        };

        let hdr_old = sign_message(Some(&old_active), msg).unwrap();
        let hdr_new = sign_message(Some(&new_active), msg).unwrap();
        assert!(verify_signed_message(DkimAlgorithm::Rsa2048, &pub_old, &hdr_old, msg).unwrap());
        assert!(verify_signed_message(DkimAlgorithm::Rsa2048, &pub_new, &hdr_new, msg).unwrap());
    }
}
