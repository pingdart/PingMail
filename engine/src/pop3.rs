use std::sync::Arc;
use crate::auth::{AuthError, AuthService};

#[derive(Debug, PartialEq, Eq)]
pub enum Pop3State {
    Authorization,
    Transaction(String),
}

#[derive(Debug, PartialEq, Eq)]
pub struct Pop3Response {
    pub ok: bool,
    pub message: String,
}

pub struct Pop3Session {
    auth: Arc<AuthService>,
    client_ip: String,
    pending_user: Option<String>,
    state: Pop3State,
}

impl Pop3Session {
    pub fn new(auth: Arc<AuthService>, client_ip: impl Into<String>) -> Self {
        Self {
            auth,
            client_ip: client_ip.into(),
            pending_user: None,
            state: Pop3State::Authorization,
        }
    }

    pub fn user(&mut self, email: &str) -> Pop3Response {
        self.pending_user = Some(email.to_string());
        Pop3Response {
            ok: true,
            message: "USER accepted".into(),
        }
    }

    pub fn pass(&mut self, password: &str) -> Pop3Response {
        let Some(email) = self.pending_user.as_deref() else {
            return Pop3Response {
                ok: false,
                message: "USER required first".into(),
            };
        };

        match self.auth.authenticate(&self.client_ip, email, password) {
            Ok(rec) => {
                self.state = Pop3State::Transaction(rec.email);
                Pop3Response {
                    ok: true,
                    message: "Mailbox locked and ready".into(),
                }
            }
            Err(AuthError::RateLimited) => Pop3Response {
                ok: false,
                message: "Too many authentication attempts".into(),
            },
            Err(AuthError::Rejected) => Pop3Response {
                ok: false,
                message: "Authentication failed".into(),
            },
        }
    }

    pub fn stat(&self) -> Pop3Response {
        match &self.state {
            Pop3State::Authorization => Pop3Response {
                ok: false,
                message: "Authentication required".into(),
            },
            Pop3State::Transaction(_) => Pop3Response {
                ok: true,
                message: "0 0".into(),
            },
        }
    }

    pub fn state(&self) -> &Pop3State {
        &self.state
    }
}
