use std::sync::Arc;
use crate::auth::{AuthError, AuthService};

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
}
