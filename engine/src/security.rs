use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IpRuleMode {
    Allow,
    Block,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IpRule {
    pub ip_or_cidr: String,
    pub mode: IpRuleMode,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FirewallDecision {
    Allow,
    Block(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct SpamReport {
    pub score: f32,
    pub action: &'static str,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MalwareScanReport {
    pub clean: bool,
    pub threat: Option<String>,
}

#[derive(Debug, Default)]
pub struct SecurityEngineState {
    pub rules: Vec<IpRule>,
    pub auth_failures: HashMap<String, Vec<u64>>,
    pub blocked_connections: u64,
    pub spam_quarantined: u64,
    pub malware_blocked: u64,
}

static GLOBAL_SECURITY: OnceLock<Mutex<SecurityEngineState>> = OnceLock::new();

pub fn global_security() -> &'static Mutex<SecurityEngineState> {
    GLOBAL_SECURITY.get_or_init(|| Mutex::new(SecurityEngineState::default()))
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn ip_matches_rule(ip: IpAddr, rule: &str) -> bool {
    let trimmed = rule.trim();
    if let Some((net_str, prefix_str)) = trimmed.split_once('/') {
        if let (Ok(IpAddr::V4(target)), Ok(IpAddr::V4(net)), Ok(prefix)) = (
            Ok::<IpAddr, ()>(ip),
            net_str.parse::<IpAddr>(),
            prefix_str.parse::<u32>(),
        ) {
            if prefix > 32 {
                return false;
            }
            let mask = if prefix == 0 {
                0u32
            } else {
                u32::MAX << (32 - prefix)
            };
            return (u32::from(target) & mask) == (u32::from(net) & mask);
        }
        return false;
    }

    trimmed
        .parse::<IpAddr>()
        .map(|parsed| parsed == ip)
        .unwrap_or(false)
}

/// Evaluates an incoming client IP against allowlist/blocklist rules.
/// Explicit `Allow` rules take precedence over `Block` rules.
pub fn check_ip_firewall(ip: IpAddr, rules: &[IpRule]) -> FirewallDecision {
    for r in rules {
        if r.mode == IpRuleMode::Allow && ip_matches_rule(ip, &r.ip_or_cidr) {
            return FirewallDecision::Allow;
        }
    }
    for r in rules {
        if r.mode == IpRuleMode::Block && ip_matches_rule(ip, &r.ip_or_cidr) {
            return FirewallDecision::Block(r.reason.clone());
        }
    }
    FirewallDecision::Allow
}

/// Records an authentication failure for `ip` and returns true if brute-force threshold is exceeded.
pub fn record_auth_failure(ip: &str, max_failures: usize, window_secs: u64) -> bool {
    let now = now_unix();
    let cutoff = now.saturating_sub(window_secs);
    let mut state = global_security().lock().unwrap();
    let entry = state.auth_failures.entry(ip.to_string()).or_default();
    entry.retain(|&ts| ts >= cutoff);
    entry.push(now);
    let exceeded = entry.len() >= max_failures;
    if exceeded {
        state.blocked_connections += 1;
    }
    exceeded
}

/// Built-in Rust spam heuristic scorer (runs even when external Rspamd is offline).
pub fn evaluate_spam(subject: &str, body: &str, has_dkim: bool, has_spf_pass: bool) -> SpamReport {
    let mut score = 0.0_f32;
    let mut reasons = Vec::new();
    let lower_subj = subject.to_lowercase();
    let lower_body = body.to_lowercase();

    if !has_spf_pass {
        score += 2.0;
        reasons.push("Missing SPF pass".to_string());
    }
    if !has_dkim {
        score += 1.5;
        reasons.push("Missing valid DKIM signature".to_string());
    }

    let spam_phrases = [
        "act now",
        "urgent wire transfer",
        "verify your password immediately",
        "crypto giveaway",
        "winner selected",
    ];
    for phrase in spam_phrases {
        if lower_subj.contains(phrase) || lower_body.contains(phrase) {
            score += 3.5;
            reasons.push(format!("Suspicious phrase: {phrase}"));
        }
    }

    let action = if score >= 8.0 {
        if let Ok(mut st) = global_security().lock() {
            st.spam_quarantined += 1;
        }
        "reject"
    } else if score >= 5.0 {
        if let Ok(mut st) = global_security().lock() {
            st.spam_quarantined += 1;
        }
        "quarantine"
    } else {
        "accept"
    };

    SpamReport {
        score,
        action,
        reasons,
    }
}

/// Built-in Rust attachment & malware scanner (blocks executables, ELF/PE binaries, and EICAR).
pub fn scan_attachment(filename: &str, bytes: &[u8]) -> MalwareScanReport {
    let lower = filename.trim().to_lowercase();
    let blocked_exts = [
        ".exe", ".bat", ".cmd", ".scr", ".vbs", ".js", ".jse", ".ps1", ".msi", ".dll",
    ];
    if blocked_exts.iter().any(|ext| lower.ends_with(ext)) {
        if let Ok(mut st) = global_security().lock() {
            st.malware_blocked += 1;
        }
        return MalwareScanReport {
            clean: false,
            threat: Some(format!("Blocked dangerous executable extension: {filename}")),
        };
    }

    if bytes.starts_with(b"MZ") || bytes.starts_with(b"\x7fELF") {
        if let Ok(mut st) = global_security().lock() {
            st.malware_blocked += 1;
        }
        return MalwareScanReport {
            clean: false,
            threat: Some("Blocked binary executable payload (PE/ELF header)".to_string()),
        };
    }

    // Standard EICAR antivirus test string
    let eicar = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
    if bytes.windows(eicar.len()).any(|w| w == eicar) {
        if let Ok(mut st) = global_security().lock() {
            st.malware_blocked += 1;
        }
        return MalwareScanReport {
            clean: false,
            threat: Some("EICAR-Test-Signature".to_string()),
        };
    }

    MalwareScanReport {
        clean: true,
        threat: None,
    }
}

pub fn replace_ip_rules(rules: Vec<IpRule>) {
    if let Ok(mut st) = global_security().lock() {
        st.rules = rules;
    }
}

pub fn is_ip_blocked(ip_str: &str) -> bool {
    let Ok(ip) = ip_str.parse::<IpAddr>() else {
        return false;
    };
    let Ok(mut st) = global_security().lock() else {
        return false;
    };
    let decision = check_ip_firewall(ip, &st.rules);
    if matches!(decision, FirewallDecision::Block(_)) {
        st.blocked_connections += 1;
        return true;
    }
    false
}

pub fn is_valid_public_ipv4(ip: Ipv4Addr) -> bool {
    !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn firewall_allow_overrides_cidr_block() {
        let rules = vec![
            IpRule {
                ip_or_cidr: "192.168.1.50".to_string(),
                mode: IpRuleMode::Allow,
                reason: "Trusted relay".to_string(),
            },
            IpRule {
                ip_or_cidr: "192.168.1.0/24".to_string(),
                mode: IpRuleMode::Block,
                reason: "Blocked subnet".to_string(),
            },
        ];

        let allowed_ip: IpAddr = "192.168.1.50".parse().unwrap();
        let blocked_ip: IpAddr = "192.168.1.99".parse().unwrap();
        assert_eq!(check_ip_firewall(allowed_ip, &rules), FirewallDecision::Allow);
        assert!(matches!(
            check_ip_firewall(blocked_ip, &rules),
            FirewallDecision::Block(_)
        ));
    }

    #[test]
    fn spam_and_malware_scanners_detect_threats() {
        let spam = evaluate_spam("Urgent wire transfer", "Act now", false, false);
        assert_eq!(spam.action, "reject");
        assert!(spam.score >= 8.0);

        let eicar = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
        let av = scan_attachment("invoice.txt", eicar);
        assert!(!av.clean);
        assert_eq!(av.threat.as_deref(), Some("EICAR-Test-Signature"));

        let clean = scan_attachment("report.pdf", b"%PDF-1.7 clean document");
        assert!(clean.clean);
    }
}
