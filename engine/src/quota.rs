use std::collections::HashMap;
use std::sync::{Mutex};

#[derive(Debug, Clone)]
pub struct QuotaAccount {
    pub mailbox_id: String,
    pub quota_bytes: u64,
    pub used_bytes: u64,
    pub reserved_bytes: u64,
    pub message_count: u32,
    pub is_suspended: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuotaReservation {
    pub id: String,
    pub mailbox_id: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuotaError {
    MailboxNotFound,
    MailboxSuspended,
    MessageTooLarge,
    QuotaExceeded,
}

/// Thread-safe durable quota reservation service preventing concurrent overruns.
pub struct QuotaService {
    max_message_bytes: u64,
    accounts: Mutex<HashMap<String, QuotaAccount>>,
    active_reservations: Mutex<HashMap<String, QuotaReservation>>,
    next_seq: Mutex<u64>,
}

impl QuotaService {
    pub fn new(max_message_bytes: u64) -> Self {
        Self {
            max_message_bytes,
            accounts: Mutex::new(HashMap::new()),
            active_reservations: Mutex::new(HashMap::new()),
            next_seq: Mutex::new(1),
        }
    }

    pub fn upsert_account(&self, account: QuotaAccount) {
        if let Ok(mut guard) = self.accounts.lock() {
            guard.insert(account.mailbox_id.clone(), account);
        }
    }

    pub fn get_account(&self, mailbox_id: &str) -> Option<QuotaAccount> {
        self.accounts
            .lock()
            .ok()
            .and_then(|guard| guard.get(mailbox_id).cloned())
    }

    pub fn active_reservation_count(&self, mailbox_id: &str) -> usize {
        self.active_reservations
            .lock()
            .map(|g| g.values().filter(|r| r.mailbox_id == mailbox_id).count())
            .unwrap_or(0)
    }

    /// Atomically reserves quota capacity before writing to storage.
    pub fn reserve(&self, mailbox_id: &str, bytes: u64) -> Result<QuotaReservation, QuotaError> {
        if bytes > self.max_message_bytes {
            return Err(QuotaError::MessageTooLarge);
        }

        let mut accounts = self.accounts.lock().map_err(|_| QuotaError::MailboxNotFound)?;
        let acct = accounts
            .get_mut(mailbox_id)
            .ok_or(QuotaError::MailboxNotFound)?;

        if acct.is_suspended {
            return Err(QuotaError::MailboxSuspended);
        }

        let projected = acct
            .used_bytes
            .saturating_add(acct.reserved_bytes)
            .saturating_add(bytes);
        if projected > acct.quota_bytes {
            return Err(QuotaError::QuotaExceeded);
        }

        acct.reserved_bytes = acct.reserved_bytes.saturating_add(bytes);

        let mut seq = self.next_seq.lock().unwrap();
        let res_id = format!("qres-{}", *seq);
        *seq += 1;

        let reservation = QuotaReservation {
            id: res_id.clone(),
            mailbox_id: mailbox_id.to_string(),
            bytes,
        };
        self.active_reservations
            .lock()
            .unwrap()
            .insert(res_id, reservation.clone());

        Ok(reservation)
    }

    /// Commits a reservation after durable storage write succeeds.
    pub fn commit(&self, reservation: &QuotaReservation) {
        let removed = self
            .active_reservations
            .lock()
            .ok()
            .and_then(|mut g| g.remove(&reservation.id));
        if let Some(res) = removed {
            if let Ok(mut accounts) = self.accounts.lock() {
                if let Some(acct) = accounts.get_mut(&res.mailbox_id) {
                    acct.reserved_bytes = acct.reserved_bytes.saturating_sub(res.bytes);
                    acct.used_bytes = acct.used_bytes.saturating_add(res.bytes);
                    acct.message_count = acct.message_count.saturating_add(1);
                }
            }
        }
    }

    /// Releases a reservation when storage write or delivery fails.
    pub fn release(&self, reservation: &QuotaReservation) {
        let removed = self
            .active_reservations
            .lock()
            .ok()
            .and_then(|mut g| g.remove(&reservation.id));
        if let Some(res) = removed {
            if let Ok(mut accounts) = self.accounts.lock() {
                if let Some(acct) = accounts.get_mut(&res.mailbox_id) {
                    acct.reserved_bytes = acct.reserved_bytes.saturating_sub(res.bytes);
                }
            }
        }
    }

    /// Reduces used_bytes and message_count on IMAP EXPUNGE or message deletion.
    pub fn record_expunge(&self, mailbox_id: &str, freed_bytes: u64, count: u32) {
        if let Ok(mut accounts) = self.accounts.lock() {
            if let Some(acct) = accounts.get_mut(mailbox_id) {
                acct.used_bytes = acct.used_bytes.saturating_sub(freed_bytes);
                acct.message_count = acct.message_count.saturating_sub(count);
            }
        }
    }

    /// Applies reconciled authoritative storage totals and clears stale reservations.
    pub fn apply_reconciliation(&self, mailbox_id: &str, actual_bytes: u64, actual_count: u32) {
        if let Ok(mut res_guard) = self.active_reservations.lock() {
            res_guard.retain(|_, r| r.mailbox_id != mailbox_id);
        }
        if let Ok(mut accounts) = self.accounts.lock() {
            if let Some(acct) = accounts.get_mut(mailbox_id) {
                acct.used_bytes = actual_bytes;
                acct.reserved_bytes = 0;
                acct.message_count = actual_count;
            }
        }
    }
}
