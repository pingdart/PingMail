use std::sync::Arc;
use crate::auth::{AuthError, AuthService};
use crate::delivery::{DeliveryError, DeliveryPipeline};

#[derive(Debug, PartialEq, Eq)]
pub enum ImapState {
    NotAuthenticated,
    Authenticated(String),
}

#[derive(Debug, PartialEq, Eq)]
pub struct ImapResponse {
    pub tag: String,
    pub status: &'static str,
    pub message: String,
}

pub struct ImapSession {
    auth: Arc<AuthService>,
    client_ip: String,
    state: ImapState,
}

impl ImapSession {
    pub fn new(auth: Arc<AuthService>, client_ip: impl Into<String>) -> Self {
        Self {
            auth,
            client_ip: client_ip.into(),
            state: ImapState::NotAuthenticated,
        }
    }

    pub fn login(&mut self, tag: &str, email: &str, password: &str) -> ImapResponse {
        match self.auth.authenticate(&self.client_ip, email, password) {
            Ok(rec) => {
                self.state = ImapState::Authenticated(rec.email);
                ImapResponse {
                    tag: tag.into(),
                    status: "OK",
                    message: "LOGIN completed".into(),
                }
            }
            Err(AuthError::RateLimited) => ImapResponse {
                tag: tag.into(),
                status: "NO",
                message: "[LIMIT] Too many authentication attempts".into(),
            },
            Err(AuthError::Rejected) => ImapResponse {
                tag: tag.into(),
                status: "NO",
                message: "[AUTHENTICATIONFAILED] Invalid credentials".into(),
            },
        }
    }

    pub fn select(&self, tag: &str, mailbox: &str) -> ImapResponse {
        match &self.state {
            ImapState::NotAuthenticated => ImapResponse {
                tag: tag.into(),
                status: "BAD",
                message: "Command requires authentication".into(),
            },
            ImapState::Authenticated(_) => ImapResponse {
                tag: tag.into(),
                status: "OK",
                message: format!("{} selected", mailbox),
            },
        }
    }

    pub fn state(&self) -> &ImapState {
        &self.state
    }

    pub fn append(
        &self,
        tag: &str,
        pipeline: &DeliveryPipeline,
        mailbox_id: &str,
        folder: &str,
        raw_bytes: &[u8],
    ) -> Result<String, ImapResponse> {
        if !matches!(self.state, ImapState::Authenticated(_)) {
            return Err(ImapResponse {
                tag: tag.into(),
                status: "BAD",
                message: "Command requires authentication".into(),
            });
        }
        pipeline
            .deliver_to_folder(mailbox_id, folder, raw_bytes)
            .map_err(|e| ImapResponse {
                tag: tag.into(),
                status: "NO",
                message: match e {
                    DeliveryError::Quota(_) => "[OVERQUOTA] Mailbox quota exceeded".into(),
                    DeliveryError::StorageUnavailable => "[SERVERBUG] Temporary storage failure".into(),
                    DeliveryError::Routing(_) | DeliveryError::DuplicateDelivery => "[TRYCREATE] Delivery rejected".into(),
                },
            })
    }

    /// Intra-mailbox MOVE updates folder metadata without double-counting quota storage.
    pub fn move_message(
        &self,
        tag: &str,
        pipeline: &DeliveryPipeline,
        blob_id: &str,
        target_folder: &str,
    ) -> ImapResponse {
        if !matches!(self.state, ImapState::Authenticated(_)) {
            return ImapResponse {
                tag: tag.into(),
                status: "BAD",
                message: "Command requires authentication".into(),
            };
        }
        if pipeline.storage.move_blob_folder(blob_id, target_folder) {
            ImapResponse {
                tag: tag.into(),
                status: "OK",
                message: format!("Moved to {}", target_folder),
            }
        } else {
            ImapResponse {
                tag: tag.into(),
                status: "NO",
                message: "Message not found".into(),
            }
        }
    }

    pub fn expunge_message(
        &self,
        tag: &str,
        pipeline: &DeliveryPipeline,
        mailbox_id: &str,
        blob_id: &str,
    ) -> ImapResponse {
        if !matches!(self.state, ImapState::Authenticated(_)) {
            return ImapResponse {
                tag: tag.into(),
                status: "BAD",
                message: "Command requires authentication".into(),
            };
        }
        if let Some(removed) = pipeline.storage.delete_blob(blob_id) {
            pipeline
                .quota
                .record_expunge(mailbox_id, removed.bytes.len() as u64, 1);
            ImapResponse {
                tag: tag.into(),
                status: "OK",
                message: "EXPUNGE completed".into(),
            }
        } else {
            ImapResponse {
                tag: tag.into(),
                status: "NO",
                message: "Message not found".into(),
            }
        }
    }
}
