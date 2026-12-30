use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use crate::quota::{QuotaError, QuotaService};
use crate::routing::{AliasResolver, RoutingError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeliveryError {
    Quota(QuotaError),
    Routing(RoutingError),
    DuplicateDelivery,
    StorageUnavailable,
}

#[derive(Debug, Clone)]
pub struct StoredBlob {
    pub id: String,
    pub mailbox_id: String,
    pub folder: String,
    pub bytes: Vec<u8>,
}

pub trait MessageStorage: Send + Sync {
    fn write_blob(&self, mailbox_id: &str, folder: &str, bytes: &[u8]) -> Result<String, ()>;
    fn delete_blob(&self, blob_id: &str) -> Option<StoredBlob>;
    fn move_blob_folder(&self, blob_id: &str, target_folder: &str) -> bool;
    fn list_mailbox_blobs(&self, mailbox_id: &str) -> Vec<StoredBlob>;
}

#[derive(Default)]
pub struct InMemoryMessageStorage {
    blobs: Mutex<HashMap<String, StoredBlob>>,
    fail_writes: Mutex<bool>,
    seq: Mutex<u64>,
}

impl InMemoryMessageStorage {
    pub fn set_fail_writes(&self, fail: bool) {
        if let Ok(mut g) = self.fail_writes.lock() {
            *g = fail;
        }
    }
}

impl MessageStorage for InMemoryMessageStorage {
    fn write_blob(&self, mailbox_id: &str, folder: &str, bytes: &[u8]) -> Result<String, ()> {
        if *self.fail_writes.lock().unwrap() {
            return Err(());
        }
        let mut seq = self.seq.lock().unwrap();
        let id = format!("blob-{}", *seq);
        *seq += 1;
        self.blobs.lock().unwrap().insert(
            id.clone(),
            StoredBlob {
                id: id.clone(),
                mailbox_id: mailbox_id.to_string(),
                folder: folder.to_string(),
                bytes: bytes.to_vec(),
            },
        );
        Ok(id)
    }

    fn delete_blob(&self, blob_id: &str) -> Option<StoredBlob> {
        self.blobs.lock().ok()?.remove(blob_id)
    }

    fn move_blob_folder(&self, blob_id: &str, target_folder: &str) -> bool {
        if let Ok(mut g) = self.blobs.lock() {
            if let Some(blob) = g.get_mut(blob_id) {
                blob.folder = target_folder.to_string();
                return true;
            }
        }
        false
    }

    fn list_mailbox_blobs(&self, mailbox_id: &str) -> Vec<StoredBlob> {
        self.blobs
            .lock()
            .map(|g| {
                g.values()
                    .filter(|b| b.mailbox_id == mailbox_id)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    }
}

pub struct DeliveryPipeline {
    pub quota: Arc<QuotaService>,
    pub storage: Arc<dyn MessageStorage>,
    delivered_keys: Mutex<HashSet<String>>,
}

impl DeliveryPipeline {
    pub fn new(quota: Arc<QuotaService>, storage: Arc<dyn MessageStorage>) -> Self {
        Self {
            quota,
            storage,
            delivered_keys: Mutex::new(HashSet::new()),
        }
    }

    /// Resolves alias -> destination mailbox, deduplicates retries, and enforces destination quota.
    pub fn deliver_routed(
        &self,
        resolver: &AliasResolver,
        message_id: &str,
        recipient: &str,
        folder: &str,
        raw_bytes: &[u8],
    ) -> Result<(String, String), DeliveryError> {
        let dest = resolver.resolve(recipient).map_err(DeliveryError::Routing)?;
        let dedup_key = format!("{}:{}", message_id, dest.mailbox_id);
        {
            let guard = self.delivered_keys.lock().unwrap();
            if guard.contains(&dedup_key) {
                return Err(DeliveryError::DuplicateDelivery);
            }
        }
        let blob_id = self.deliver_to_folder(&dest.mailbox_id, folder, raw_bytes)?;
        self.delivered_keys.lock().unwrap().insert(dedup_key);
        Ok((dest.mailbox_id, blob_id))
    }

    /// Reserves quota, writes durably, commits on success or releases reservation on failure.
    pub fn deliver_to_folder(
        &self,
        mailbox_id: &str,
        folder: &str,
        raw_bytes: &[u8],
    ) -> Result<String, DeliveryError> {
        let size = raw_bytes.len() as u64;
        let reservation = self
            .quota
            .reserve(mailbox_id, size)
            .map_err(DeliveryError::Quota)?;

        match self.storage.write_blob(mailbox_id, folder, raw_bytes) {
            Ok(blob_id) => {
                self.quota.commit(&reservation);
                Ok(blob_id)
            }
            Err(()) => {
                self.quota.release(&reservation);
                Err(DeliveryError::StorageUnavailable)
            }
        }
    }
}

/// Extracts a safe `https://` sender avatar URL from `X-Avatar-URL` or `BIMI-Location` headers.
pub fn extract_avatar_header(raw_eml: &str) -> Option<String> {
    let header_block = raw_eml.split("\r\n\r\n").next().unwrap_or(raw_eml);
    let header_block = header_block.split("\n\n").next().unwrap_or(header_block);
    for line in header_block.lines() {
        let trimmed = line.trim();
        let lower = trimmed.to_ascii_lowercase();
        if let Some(rest) = lower
            .strip_prefix("x-avatar-url:")
            .or_else(|| lower.strip_prefix("bimi-location:"))
        {
            let offset = trimmed.len() - rest.len();
            let value = trimmed[offset..].trim();
            if value.starts_with("https://") && !value.contains(".local") {
                return Some(value.to_string());
            }
        }
    }
    None
}
