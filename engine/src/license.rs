#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Edition {
    Free,
    Basic,
    Pro,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entitlements {
    pub max_domains: u32,
    pub max_mailboxes: u32,
    pub advanced_security: bool,
    pub backup: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LicenseState {
    pub edition: Edition,
    pub entitlements: Entitlements,
    pub expires_at_unix: Option<i64>,
    pub grace_period_days: i64,
    pub revoked: bool,
}

impl LicenseState {
    pub fn free_default() -> Self {
        Self {
            edition: Edition::Free,
            entitlements: Entitlements {
                max_domains: 1,
                max_mailboxes: 10,
                advanced_security: false,
                backup: false,
            },
            expires_at_unix: None,
            grace_period_days: 14,
            revoked: false,
        }
    }

    pub fn effective_entitlements(&self, now_unix: i64) -> Entitlements {
        if self.revoked {
            return Self::free_default().entitlements;
        }
        if let Some(exp) = self.expires_at_unix {
            if now_unix > exp + self.grace_period_days * 86400 {
                return Self::free_default().entitlements;
            }
        }
        self.entitlements.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::{Edition, Entitlements, LicenseState};

    #[test]
    fn enforces_grace_period_and_revocation_fallback() {
        let pro = LicenseState {
            edition: Edition::Pro,
            entitlements: Entitlements {
                max_domains: 50,
                max_mailboxes: 500,
                advanced_security: true,
                backup: true,
            },
            expires_at_unix: Some(1_000_000),
            grace_period_days: 14,
            revoked: false,
        };

        assert_eq!(pro.effective_entitlements(1_000_000 + 86400).max_domains, 50);
        assert_eq!(pro.effective_entitlements(1_000_000 + 15 * 86400).max_domains, 1);

        let revoked = LicenseState { revoked: true, ..pro };
        assert_eq!(revoked.effective_entitlements(1_000_000).max_domains, 1);
    }
}
