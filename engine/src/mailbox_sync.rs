use std::collections::HashMap;
use std::sync::Mutex;
use crate::delivery::DeliveryPipeline;
use crate::dkim::{sign_message, DkimError, SigningKey};
use crate::queue::{DeliveryStatus, QueueJob};

#[derive(Debug, Clone)]
pub struct SyncedMessage {
    pub id: String,
    pub folder: String,
    pub original_folder: Option<String>,
    pub imap_uid: u32,
    pub message_id_header: String,
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    pub blob_id: String,
}

#[derive(Debug, Clone)]
pub struct FolderSyncState {
    pub uid_validity: u32,
    pub uid_next: u32,
    pub sync_cursor: u64,
}

#[derive(Default)]
pub struct UidMailboxSync {
    folders: Mutex<HashMap<String, FolderSyncState>>,
    messages: Mutex<HashMap<String, SyncedMessage>>,
}

impl UidMailboxSync {
    pub fn init_folder(&self, name: &str, uid_validity: u32) {
        self.folders.lock().unwrap().insert(
            name.to_string(),
            FolderSyncState {
                uid_validity,
                uid_next: 1,
                sync_cursor: 0,
            },
        );
    }

    pub fn folder_state(&self, name: &str) -> Option<FolderSyncState> {
        self.folders.lock().unwrap().get(name).cloned()
    }

    pub fn deliver_inbound(
        &self,
        pipeline: &DeliveryPipeline,
        mailbox_id: &str,
        folder: &str,
        msg_id: &str,
        message_id_header: &str,
        in_reply_to: Option<String>,
        references: Vec<String>,
        raw_bytes: &[u8],
    ) -> Result<SyncedMessage, crate::delivery::DeliveryError> {
        let blob_id = pipeline.deliver_to_folder(mailbox_id, folder, raw_bytes)?;
        let mut folders = self.folders.lock().unwrap();
        let state = folders.entry(folder.to_string()).or_insert(FolderSyncState {
            uid_validity: 1,
            uid_next: 1,
            sync_cursor: 0,
        });
        let uid = state.uid_next;
        state.uid_next += 1;
        state.sync_cursor += 1;

        let synced = SyncedMessage {
            id: msg_id.to_string(),
            folder: folder.to_string(),
            original_folder: None,
            imap_uid: uid,
            message_id_header: message_id_header.to_string(),
            in_reply_to,
            references,
            blob_id,
        };
        self.messages
            .lock()
            .unwrap()
            .insert(msg_id.to_string(), synced.clone());
        Ok(synced)
    }

    pub fn move_to_folder(
        &self,
        pipeline: &DeliveryPipeline,
        msg_id: &str,
        target_folder: &str,
        save_original: bool,
    ) -> Option<SyncedMessage> {
        let mut msgs = self.messages.lock().unwrap();
        let msg = msgs.get_mut(msg_id)?;
        if !pipeline.storage.move_blob_folder(&msg.blob_id, target_folder) {
            return None;
        }
        let mut folders = self.folders.lock().unwrap();
        let state = folders.entry(target_folder.to_string()).or_insert(FolderSyncState {
            uid_validity: 1,
            uid_next: 1,
            sync_cursor: 0,
        });
        let new_uid = state.uid_next;
        state.uid_next += 1;
        state.sync_cursor += 1;

        if save_original {
            msg.original_folder = Some(msg.folder.clone());
        }
        msg.folder = target_folder.to_string();
        msg.imap_uid = new_uid;
        Some(msg.clone())
    }

    pub fn restore_from_trash(
        &self,
        pipeline: &DeliveryPipeline,
        msg_id: &str,
    ) -> Option<SyncedMessage> {
        let orig = self
            .messages
            .lock()
            .unwrap()
            .get(msg_id)
            .and_then(|m| m.original_folder.clone())?;
        self.move_to_folder(pipeline, msg_id, &orig, false)
    }
}

/// Processes a queued outbound message with lease fencing and DKIM signing.
pub fn process_outbound_job(
    job: &mut QueueJob,
    signing_key: Option<&SigningKey>,
    raw_message: &str,
    remote_accepts: bool,
) -> Result<String, DkimError> {
    let epoch = job.acquire_lease().map_err(|_| DkimError::InvalidMessage)?;
    let dkim_header = sign_message(signing_key, raw_message)?;
    if remote_accepts {
        let _ = job.mark_delivered(epoch);
        Ok(dkim_header)
    } else {
        let _ = job.record_failure(epoch);
        if job.status == DeliveryStatus::DeadLetter {
            Err(DkimError::CryptoFailure("permanent 5xx bounce"))
        } else {
            Ok(dkim_header)
        }
    }
}
