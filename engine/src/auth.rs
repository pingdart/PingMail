use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MailboxStatus {
    Active,
    Suspended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DomainStatus {
    Ready,
    PendingDns,
    Suspended,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MailboxAuthRecord {
    pub id: String,
    pub email: String,
    pub domain: String,
    pub domain_status: DomainStatus,
    pub domain_receiving_enabled: bool,
    pub mailbox_status: MailboxStatus,
    pub password_hash: String,
    pub credential_version: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthError {
    Rejected,
    RateLimited,
}

pub trait MailboxStore: Send + Sync {
    fn find_by_email(&self, normalized_email: &str) -> Option<MailboxAuthRecord>;
}

pub trait PasswordVerifier: Send + Sync {
    fn verify(&self, stored_hash: &str, candidate_password: &str) -> bool;
}

/// Thread-safe store with explicit cache invalidation support.
#[derive(Default)]
pub struct InMemoryMailboxStore {
    records: RwLock<HashMap<String, MailboxAuthRecord>>,
}

impl InMemoryMailboxStore {
    pub fn upsert(&self, record: MailboxAuthRecord) {
        let key = normalize_email(&record.email);
        if let Ok(mut guard) = self.records.write() {
            guard.insert(key, record);
        }
    }

    pub fn remove(&self, email: &str) {
        let key = normalize_email(email);
        if let Ok(mut guard) = self.records.write() {
            guard.remove(&key);
        }
    }
}

impl MailboxStore for InMemoryMailboxStore {
    fn find_by_email(&self, normalized_email: &str) -> Option<MailboxAuthRecord> {
        self.records
            .read()
            .ok()
            .and_then(|guard| guard.get(normalized_email).cloned())
    }
}

pub fn normalize_email(email: &str) -> String {
    email.trim().to_ascii_lowercase()
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Authoritative Rust protocol authentication boundary with rate limiting and cache invalidation.
pub struct AuthService {
    store: Arc<dyn MailboxStore>,
    verifier: Arc<dyn PasswordVerifier>,
    cache: RwLock<HashMap<String, MailboxAuthRecord>>,
    rate_limits: RwLock<HashMap<String, (u32, Instant)>>,
    max_failures: u32,
    window: Duration,
}

impl AuthService {
    pub fn new(
        store: Arc<dyn MailboxStore>,
        verifier: Arc<dyn PasswordVerifier>,
        max_failures: u32,
        window: Duration,
    ) -> Self {
        Self {
            store,
            verifier,
            cache: RwLock::new(HashMap::new()),
            rate_limits: RwLock::new(HashMap::new()),
            max_failures,
            window,
        }
    }

    pub fn invalidate(&self, email: &str) {
        let key = normalize_email(email);
        if let Ok(mut guard) = self.cache.write() {
            guard.remove(&key);
        }
    }

    pub fn authenticate(
        &self,
        client_ip: &str,
        raw_email: &str,
        password: &str,
    ) -> Result<MailboxAuthRecord, AuthError> {
        let email = normalize_email(raw_email);
        if email.is_empty() || password.is_empty() {
            return Err(AuthError::Rejected);
        }

        let rl_key = format!("{}:{}", client_ip, email);
        if self.is_rate_limited(&rl_key) {
            return Err(AuthError::RateLimited);
        }

        let record = self.lookup_with_cache(&email).ok_or_else(|| {
            self.record_failure(&rl_key);
            AuthError::Rejected
        })?;

        if record.mailbox_status != MailboxStatus::Active
            || record.domain_status == DomainStatus::Suspended
            || !record.domain_receiving_enabled
        {
            self.record_failure(&rl_key);
            return Err(AuthError::Rejected);
        }

        if !self.verifier.verify(&record.password_hash, password) {
            self.record_failure(&rl_key);
            return Err(AuthError::Rejected);
        }

        self.clear_failures(&rl_key);
        Ok(record)
    }

    fn lookup_with_cache(&self, normalized_email: &str) -> Option<MailboxAuthRecord> {
        if let Ok(guard) = self.cache.read() {
            if let Some(cached) = guard.get(normalized_email) {
                return Some(cached.clone());
            }
        }
        let fresh = self.store.find_by_email(normalized_email)?;
        if let Ok(mut guard) = self.cache.write() {
            guard.insert(normalized_email.to_string(), fresh.clone());
        }
        Some(fresh)
    }

    fn is_rate_limited(&self, key: &str) -> bool {
        let now = Instant::now();
        if let Ok(guard) = self.rate_limits.read() {
            if let Some((count, reset_at)) = guard.get(key) {
                return *reset_at > now && *count >= self.max_failures;
            }
        }
        false
    }

    fn record_failure(&self, key: &str) {
        let now = Instant::now();
        if let Ok(mut guard) = self.rate_limits.write() {
            let entry = guard
                .entry(key.to_string())
                .or_insert((0, now + self.window));
            if entry.1 <= now {
                *entry = (1, now + self.window);
            } else {
                entry.0 += 1;
            }
        }
    }

    fn clear_failures(&self, key: &str) {
        if let Ok(mut guard) = self.rate_limits.write() {
            guard.remove(key);
        }
    }
}
