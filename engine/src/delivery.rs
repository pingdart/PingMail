use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use crate::quota::{QuotaError, QuotaService};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeliveryError {
    Quota(QuotaError),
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
}

impl DeliveryPipeline {
    pub fn new(quota: Arc<QuotaService>, storage: Arc<dyn MessageStorage>) -> Self {
        Self { quota, storage }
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
