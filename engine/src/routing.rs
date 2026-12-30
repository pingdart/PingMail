use std::collections::{HashMap, HashSet};
use std::sync::RwLock;

const MAX_ALIAS_HOPS: usize = 5;

#[derive(Debug, Clone)]
pub struct AliasRecord {
    pub source_email: String,
    pub target_mailbox_id: String,
    pub target_email: String,
    pub is_active: bool,
    pub target_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedDestination {
    pub original_recipient: String,
    pub mailbox_id: String,
    pub target_email: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RoutingError {
    AliasLoop,
    HopLimitExceeded,
    InactiveTarget,
    NotFound,
}

#[derive(Default)]
pub struct AliasResolver {
    aliases: RwLock<HashMap<String, AliasRecord>>,
    mailboxes: RwLock<HashMap<String, (String, bool)>>, // email -> (mailbox_id, active)
}

impl AliasResolver {
    pub fn register_mailbox(&self, email: &str, mailbox_id: &str, active: bool) {
        if let Ok(mut g) = self.mailboxes.write() {
            g.insert(
                email.trim().to_ascii_lowercase(),
                (mailbox_id.to_string(), active),
            );
        }
    }

    pub fn upsert_alias(&self, record: AliasRecord) {
        if let Ok(mut g) = self.aliases.write() {
            g.insert(record.source_email.trim().to_ascii_lowercase(), record);
        }
    }

    /// Resolves an incoming recipient address to its final active mailbox, detecting loops.
    pub fn resolve(&self, raw_recipient: &str) -> Result<ResolvedDestination, RoutingError> {
        let original = raw_recipient.trim().to_ascii_lowercase();
        let mut current = original.clone();
        let mut visited = HashSet::new();

        for _ in 0..MAX_ALIAS_HOPS {
            if !visited.insert(current.clone()) {
                return Err(RoutingError::AliasLoop);
            }

            let alias_opt = self
                .aliases
                .read()
                .ok()
                .and_then(|g| g.get(&current).cloned());

            if let Some(alias) = alias_opt {
                if !alias.is_active || !alias.target_active {
                    return Err(RoutingError::InactiveTarget);
                }
                let next_email = alias.target_email.trim().to_ascii_lowercase();
                // Check if next_email is itself an alias; if not, return destination mailbox.
                let is_chained = self
                    .aliases
                    .read()
                    .ok()
                    .map(|g| g.contains_key(&next_email))
                    .unwrap_or(false);
                if !is_chained {
                    return Ok(ResolvedDestination {
                        original_recipient: original,
                        mailbox_id: alias.target_mailbox_id,
                        target_email: next_email,
                    });
                }
                current = next_email;
                continue;
            }

            if let Ok(mbs) = self.mailboxes.read() {
                if let Some((mb_id, active)) = mbs.get(&current) {
                    if !*active {
                        return Err(RoutingError::InactiveTarget);
                    }
                    return Ok(ResolvedDestination {
                        original_recipient: original,
                        mailbox_id: mb_id.clone(),
                        target_email: current,
                    });
                }
            }

            return Err(RoutingError::NotFound);
        }

        Err(RoutingError::HopLimitExceeded)
    }
}
