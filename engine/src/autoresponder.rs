use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Debug, Clone)]
pub struct AutoresponderConfig {
    pub mailbox_id: String,
    pub mailbox_email: String,
    pub is_enabled: bool,
    pub subject: String,
    pub body: String,
    pub starts_at_unix: Option<i64>,
    pub ends_at_unix: Option<i64>,
    pub suppress_window_secs: i64,
}

#[derive(Debug, Clone)]
pub struct IncomingMessageMeta {
    pub sender: String,
    pub auto_submitted: Option<String>,
    pub precedence: Option<String>,
    pub list_unsubscribe: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutoresponderReply {
    pub to: String,
    pub subject: String,
    pub body: String,
}

#[derive(Default)]
pub struct AutoresponderEngine {
    configs: Mutex<HashMap<String, AutoresponderConfig>>,
    // (mailbox_id, sender_email) -> suppress_until_unix
    suppressions: Mutex<HashMap<(String, String), i64>>,
}

impl AutoresponderEngine {
    pub fn upsert_config(&self, cfg: AutoresponderConfig) {
        self.configs
            .lock()
            .unwrap()
            .insert(cfg.mailbox_id.clone(), cfg);
    }

    pub fn is_automated_sender(meta: &IncomingMessageMeta, mailbox_email: &str) -> bool {
        let sender = meta.sender.trim().to_ascii_lowercase();
        if sender.is_empty() || sender == "<>" || sender == mailbox_email.trim().to_ascii_lowercase() {
            return true;
        }
        if sender.starts_with("mailer-daemon@") || sender.starts_with("postmaster@") {
            return true;
        }
        if let Some(auto_sub) = &meta.auto_submitted {
            if !auto_sub.trim().eq_ignore_ascii_case("no") {
                return true;
            }
        }
        if let Some(prec) = &meta.precedence {
            let p = prec.trim().to_ascii_lowercase();
            if matches!(p.as_str(), "bulk" | "list" | "junk") {
                return true;
            }
        }
        meta.list_unsubscribe
    }

    /// Atomically claims the `suppress_until` window before generating a reply.
    pub fn try_generate_reply(
        &self,
        mailbox_id: &str,
        meta: &IncomingMessageMeta,
        now_unix: i64,
    ) -> Option<AutoresponderReply> {
        let cfg = self.configs.lock().unwrap().get(mailbox_id).cloned()?;
        if !cfg.is_enabled {
            return None;
        }
        if let Some(start) = cfg.starts_at_unix {
            if now_unix < start {
                return None;
            }
        }
        if let Some(end) = cfg.ends_at_unix {
            if now_unix > end {
                return None;
            }
        }
        if Self::is_automated_sender(meta, &cfg.mailbox_email) {
            return None;
        }

        let sender = meta.sender.trim().to_ascii_lowercase();
        let key = (mailbox_id.to_string(), sender.clone());

        let mut sup = self.suppressions.lock().unwrap();
        if let Some(&suppress_until) = sup.get(&key) {
            if now_unix < suppress_until {
                return None;
            }
        }
        sup.insert(key, now_unix + cfg.suppress_window_secs);

        Some(AutoresponderReply {
            to: sender,
            subject: cfg.subject,
            body: cfg.body,
        })
    }
}
