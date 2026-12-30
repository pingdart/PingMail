use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use crate::queue::{DeliveryStatus, QueueJob};

const MAX_FORWARDING_HOPS: u8 = 5;
const MAX_RULES_PER_MAILBOX: usize = 5;

#[derive(Debug, Clone)]
pub struct ForwardingRule {
    pub mailbox_id: String,
    pub mailbox_email: String,
    pub forward_to: String,
    pub keep_copy: bool,
    pub is_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ForwardingAction {
    DeliverLocal { target_email: String },
    EnqueueExternal { job: QueueJob, target_email: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ForwardingError {
    LoopDetected,
    HopLimitExceeded,
    RuleLimitExceeded,
}

#[derive(Default)]
pub struct ForwardingEngine {
    rules: Mutex<HashMap<String, Vec<ForwardingRule>>>,
    enqueued_keys: Mutex<HashSet<String>>, // (message_id, target) idempotency
}

impl ForwardingEngine {
    pub fn add_rule(&self, rule: ForwardingRule) -> Result<(), ForwardingError> {
        let mut g = self.rules.lock().unwrap();
        let list = g.entry(rule.mailbox_id.clone()).or_default();
        if list.len() >= MAX_RULES_PER_MAILBOX {
            return Err(ForwardingError::RuleLimitExceeded);
        }
        list.push(rule);
        Ok(())
    }

    /// Evaluates forwarding rules for a message, blocking loops and enforcing idempotency.
    pub fn plan_forwarding(
        &self,
        mailbox_id: &str,
        message_id: &str,
        hop_count: u8,
        seen_addresses: &[String],
        local_domains: &[&str],
    ) -> Result<(bool, Vec<ForwardingAction>), ForwardingError> {
        if hop_count >= MAX_FORWARDING_HOPS {
            return Err(ForwardingError::HopLimitExceeded);
        }

        let rules = self
            .rules
            .lock()
            .unwrap()
            .get(mailbox_id)
            .cloned()
            .unwrap_or_default();

        let active_rules: Vec<_> = rules.into_iter().filter(|r| r.is_active).collect();
        if active_rules.is_empty() {
            return Ok((true, Vec::new()));
        }

        let keep_copy = active_rules.iter().any(|r| r.keep_copy);
        let seen_set: HashSet<String> = seen_addresses
            .iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .collect();

        let mut actions = Vec::new();
        let mut enqueued = self.enqueued_keys.lock().unwrap();

        for rule in active_rules {
            let target = rule.forward_to.trim().to_ascii_lowercase();
            if target == rule.mailbox_email.trim().to_ascii_lowercase() || seen_set.contains(&target)
            {
                return Err(ForwardingError::LoopDetected);
            }

            let target_domain = target.split('@').nth(1).unwrap_or("");
            let is_local = local_domains
                .iter()
                .any(|d| d.eq_ignore_ascii_case(target_domain));

            if is_local {
                actions.push(ForwardingAction::DeliverLocal {
                    target_email: target,
                });
            } else {
                let dedup_key = format!("{}:{}", message_id, target);
                if enqueued.insert(dedup_key) {
                    actions.push(ForwardingAction::EnqueueExternal {
                        target_email: target.clone(),
                        job: QueueJob {
                            id: format!("fwd-{}-{}", message_id, target),
                            attempts: 0,
                            max_attempts: 8,
                            lease_epoch: 0,
                            status: DeliveryStatus::Pending,
                        },
                    });
                }
            }
        }

        Ok((keep_copy, actions))
    }
}
