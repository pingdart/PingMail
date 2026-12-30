use crate::delivery::MessageStorage;
use crate::quota::QuotaService;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReconciliationReport {
    pub mailbox_id: String,
    pub previous_used_bytes: u64,
    pub actual_used_bytes: u64,
    pub previous_message_count: u32,
    pub actual_message_count: u32,
    pub cleared_reservations: usize,
    pub repaired: bool,
}

/// Compares actual stored blobs against `mailbox_usage` and repairs discrepancies safely.
pub fn reconcile_mailbox_usage(
    mailbox_id: &str,
    quota: &QuotaService,
    storage: &dyn MessageStorage,
) -> Option<ReconciliationReport> {
    let before = quota.get_account(mailbox_id)?;
    let blobs = storage.list_mailbox_blobs(mailbox_id);
    let actual_bytes: u64 = blobs.iter().map(|b| b.bytes.len() as u64).sum();
    let actual_count = blobs.len() as u32;
    let cleared_reservations = quota.active_reservation_count(mailbox_id);

    let repaired = before.used_bytes != actual_bytes
        || before.message_count != actual_count
        || cleared_reservations > 0;

    if repaired {
        quota.apply_reconciliation(mailbox_id, actual_bytes, actual_count);
    }

    Some(ReconciliationReport {
        mailbox_id: mailbox_id.to_string(),
        previous_used_bytes: before.used_bytes,
        actual_used_bytes: actual_bytes,
        previous_message_count: before.message_count,
        actual_message_count: actual_count,
        cleared_reservations,
        repaired,
    })
}
