use std::sync::Arc;
use std::thread;
use std::time::Duration;

use pingdart_mail_engine::auth::{
    constant_time_eq, AuthService, DomainStatus, InMemoryMailboxStore, MailboxAuthRecord,
    MailboxStatus, PasswordVerifier,
};
use pingdart_mail_engine::delivery::{DeliveryError, DeliveryPipeline, InMemoryMessageStorage};
use pingdart_mail_engine::imap::ImapSession;
use pingdart_mail_engine::quota::{QuotaAccount, QuotaError, QuotaService};
use pingdart_mail_engine::reconcile::reconcile_mailbox_usage;
use pingdart_mail_engine::smtp::SmtpSession;

struct TestVerifier;
impl PasswordVerifier for TestVerifier {
    fn verify(&self, stored_hash: &str, candidate: &str) -> bool {
        constant_time_eq(stored_hash.as_bytes(), candidate.as_bytes())
    }
}

fn setup_auth(email: &str) -> Arc<AuthService> {
    let store = Arc::new(InMemoryMailboxStore::default());
    store.upsert(MailboxAuthRecord {
        id: "mb-1".into(),
        email: email.into(),
        domain: "company.com".into(),
        domain_status: DomainStatus::Ready,
        domain_receiving_enabled: true,
        mailbox_status: MailboxStatus::Active,
        password_hash: "pass123".into(),
        credential_version: 1,
    });
    Arc::new(AuthService::new(
        store,
        Arc::new(TestVerifier),
        5,
        Duration::from_secs(60),
    ))
}

#[test]
fn quota_enforcement_concurrency_imap_and_reconciliation() {
    let quota = Arc::new(QuotaService::new(500)); // max message size = 500 bytes
    quota.upsert_account(QuotaAccount {
        mailbox_id: "mb-1".into(),
        quota_bytes: 1000,
        used_bytes: 0,
        reserved_bytes: 0,
        message_count: 0,
        is_suspended: false,
    });

    let storage = Arc::new(InMemoryMessageStorage::default());
    let pipeline = Arc::new(DeliveryPipeline::new(quota.clone(), storage.clone()));
    let auth = setup_auth("alice@company.com");

    // 1. Message within quota -> 250 Delivered
    let mut smtp = SmtpSession::new(auth.clone(), "10.0.0.1");
    smtp.mail_from("sender@example.com");
    smtp.rcpt_to("alice@company.com", true);
    assert_eq!(smtp.data_deliver(&pipeline, "mb-1", &[b'a'; 300]).code, 250);
    assert_eq!(quota.get_account("mb-1").unwrap().used_bytes, 300);

    // 2. Message exceeds configured max message size -> 552
    assert_eq!(smtp.data_deliver(&pipeline, "mb-1", &[b'b'; 501]).code, 552);

    // 3. Concurrent deliveries -> no quota overrun (remaining = 700, 4 threads x 300 bytes -> max 2 succeed)
    let handles: Vec<_> = (0..4)
        .map(|_| {
            let p = pipeline.clone();
            thread::spawn(move || p.deliver_to_folder("mb-1", "INBOX", &[b'c'; 300]).is_ok())
        })
        .collect();
    let successes: usize = handles
        .into_iter()
        .map(|h| h.join().unwrap())
        .filter(|ok| *ok)
        .count();
    assert_eq!(successes, 2);
    let acct = quota.get_account("mb-1").unwrap();
    assert_eq!(acct.used_bytes, 900);
    assert_eq!(acct.reserved_bytes, 0);
    assert_eq!(acct.message_count, 3);

    // 4. Message exceeds remaining quota -> 552
    assert_eq!(smtp.data_deliver(&pipeline, "mb-1", &[b'd'; 200]).code, 552);

    // 5. Failed file write -> 451 & reservation released
    storage.set_fail_writes(true);
    assert_eq!(smtp.data_deliver(&pipeline, "mb-1", &[b'e'; 50]).code, 451);
    assert_eq!(quota.get_account("mb-1").unwrap().reserved_bytes, 0);
    storage.set_fail_writes(false);

    // 6. IMAP folder MOVE -> no double-counting; EXPUNGE -> usage reduced
    let mut imap = ImapSession::new(auth.clone(), "10.0.0.2");
    assert_eq!(imap.login("T1", "alice@company.com", "pass123").status, "OK");
    assert_eq!(imap.move_message("T2", &pipeline, "blob-0", "Archive").status, "OK");
    assert_eq!(quota.get_account("mb-1").unwrap().used_bytes, 900);
    assert_eq!(imap.expunge_message("T3", &pipeline, "mb-1", "blob-0").status, "OK");
    assert_eq!(quota.get_account("mb-1").unwrap().used_bytes, 600);
    assert_eq!(quota.get_account("mb-1").unwrap().message_count, 2);

    // 7. Reconciliation repairs accounting discrepancy
    quota.upsert_account(QuotaAccount {
        mailbox_id: "mb-1".into(),
        quota_bytes: 1000,
        used_bytes: 999,
        reserved_bytes: 50,
        message_count: 9,
        is_suspended: false,
    });
    let report = reconcile_mailbox_usage("mb-1", &quota, storage.as_ref()).unwrap();
    assert!(report.repaired);
    assert_eq!(report.actual_used_bytes, 600);
    assert_eq!(report.actual_message_count, 2);

    // 8. Suspended mailbox rejects delivery
    quota.upsert_account(QuotaAccount {
        mailbox_id: "mb-2".into(),
        quota_bytes: 1000,
        used_bytes: 0,
        reserved_bytes: 0,
        message_count: 0,
        is_suspended: true,
    });
    assert_eq!(
        pipeline.deliver_to_folder("mb-2", "INBOX", b"hello"),
        Err(DeliveryError::Quota(QuotaError::MailboxSuspended))
    );
}
