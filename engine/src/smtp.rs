use std::sync::Arc;
use crate::auth::{normalize_email, AuthError, AuthService};

#[derive(Debug, PartialEq, Eq)]
pub struct SmtpResponse {
    pub code: u16,
    pub message: String,
}

pub struct SmtpSession {
    auth: Arc<AuthService>,
    client_ip: String,
    authenticated_user: Option<String>,
    mail_from: Option<String>,
    recipients: Vec<String>,
}

impl SmtpSession {
    pub fn new(auth: Arc<AuthService>, client_ip: impl Into<String>) -> Self {
        Self {
            auth,
            client_ip: client_ip.into(),
            authenticated_user: None,
            mail_from: None,
            recipients: Vec::new(),
        }
    }

    pub fn auth_plain(&mut self, email: &str, password: &str) -> SmtpResponse {
        match self.auth.authenticate(&self.client_ip, email, password) {
            Ok(rec) => {
                self.authenticated_user = Some(rec.email);
                SmtpResponse {
                    code: 235,
                    message: "2.7.0 Authentication successful".into(),
                }
            }
            Err(AuthError::RateLimited) => SmtpResponse {
                code: 454,
                message: "4.7.0 Too many authentication failures".into(),
            },
            Err(AuthError::Rejected) => SmtpResponse {
                code: 535,
                message: "5.7.8 Authentication credentials invalid".into(),
            },
        }
    }

    pub fn mail_from(&mut self, sender: &str) -> SmtpResponse {
        let normalized = normalize_email(sender);
        if let Some(authed) = &self.authenticated_user {
            if &normalized != authed {
                return SmtpResponse {
                    code: 553,
                    message: "5.7.1 Sender address rejected: not owned by authenticated user".into(),
                };
            }
        }
        self.mail_from = Some(normalized);
        SmtpResponse {
            code: 250,
            message: "2.1.0 Ok".into(),
        }
    }

    /// Prevents open-relay by requiring authentication for any external recipient.
    pub fn rcpt_to(&mut self, recipient: &str, is_local_domain: bool) -> SmtpResponse {
        if self.mail_from.is_none() {
            return SmtpResponse {
                code: 503,
                message: "5.5.1 Need MAIL command".into(),
            };
        }
        if !is_local_domain && self.authenticated_user.is_none() {
            return SmtpResponse {
                code: 530,
                message: "5.7.0 Authentication required for relay".into(),
            };
        }
        self.recipients.push(normalize_email(recipient));
        SmtpResponse {
            code: 250,
            message: "2.1.5 Ok".into(),
        }
    }

    pub fn authenticated_user(&self) -> Option<&str> {
        self.authenticated_user.as_deref()
    }
}
