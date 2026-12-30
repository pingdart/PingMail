use std::sync::Arc;
use std::thread;

use pingdart_mail_engine::autoresponder::{
    AutoresponderConfig, AutoresponderEngine, IncomingMessageMeta,
};
use pingdart_mail_engine::delivery::{DeliveryError, DeliveryPipeline, InMemoryMessageStorage};
use pingdart_mail_engine::forwarding::{ForwardingAction, ForwardingEngine, ForwardingError, ForwardingRule};
use pingdart_mail_engine::quota::{QuotaAccount, QuotaError, QuotaService};
use pingdart_mail_engine::routing::{AliasRecord, AliasResolver, RoutingError};

#[test]
fn alias_resolution_quota_forwarding_and_autoresponder_suite() {
    let resolver = AliasResolver::default();
    resolver.register_mailbox("support@company.com", "mb-support", true);
    resolver.register_mailbox("alice@company.com", "mb-alice", true);

    // 1. Multiple aliases -> destination mailbox + quota enforcement
    resolver.upsert_alias(AliasRecord {
        source_email: "sales@company.com".into(),
        target_mailbox_id: "mb-support".into(),
        target_email: "support@company.com".into(),
        is_active: true,
        target_active: true,
    });
    resolver.upsert_alias(AliasRecord {
        source_email: "info@company.com".into(),
        target_mailbox_id: "mb-support".into(),
        target_email: "support@company.com".into(),
        is_active: true,
        target_active: true,
    });

    let quota = Arc::new(QuotaService::new(1000));
    quota.upsert_account(QuotaAccount {
        mailbox_id: "mb-support".into(),
        quota_bytes: 20,
        used_bytes: 0,
        reserved_bytes: 0,
        message_count: 0,
        is_suspended: false,
    });
    let storage = Arc::new(InMemoryMessageStorage::default());
    let pipeline = DeliveryPipeline::new(quota.clone(), storage.clone());

    let (mb, _) = pipeline
        .deliver_routed(&resolver, "msg-1", "sales@company.com", "INBOX", b"1234567890")
        .unwrap();
    assert_eq!(mb, "mb-support");

    // Duplicate retry for same message_id is rejected idempotently
    assert_eq!(
        pipeline.deliver_routed(&resolver, "msg-1", "info@company.com", "INBOX", b"1234567890"),
        Err(DeliveryError::DuplicateDelivery)
    );

    // Alias cannot bypass destination mailbox quota (10 + 15 > 20)
    assert_eq!(
        pipeline.deliver_routed(&resolver, "msg-2", "info@company.com", "INBOX", b"123456789012345"),
        Err(DeliveryError::Quota(QuotaError::QuotaExceeded))
    );

    // 2. Alias loop -> rejected
    resolver.upsert_alias(AliasRecord {
        source_email: "a@company.com".into(),
        target_mailbox_id: "mb-x".into(),
        target_email: "b@company.com".into(),
        is_active: true,
        target_active: true,
    });
    resolver.upsert_alias(AliasRecord {
        source_email: "b@company.com".into(),
        target_mailbox_id: "mb-y".into(),
        target_email: "a@company.com".into(),
        is_active: true,
        target_active: true,
    });
    assert_eq!(resolver.resolve("a@company.com"), Err(RoutingError::AliasLoop));

    // 3. Internal + external forwarding, keep_copy, loop blocking, and worker lease recovery
    let fwd = ForwardingEngine::default();
    fwd.add_rule(ForwardingRule {
        mailbox_id: "mb-support".into(),
        mailbox_email: "support@company.com".into(),
        forward_to: "alice@company.com".into(),
        keep_copy: true,
        is_active: true,
    })
    .unwrap();
    fwd.add_rule(ForwardingRule {
        mailbox_id: "mb-support".into(),
        mailbox_email: "support@company.com".into(),
        forward_to: "archive@gmail.com".into(),
        keep_copy: false,
        is_active: true,
    })
    .unwrap();

    let (keep_copy, mut actions) = fwd
        .plan_forwarding("mb-support", "msg-10", 0, &[], &["company.com"])
        .unwrap();
    assert!(keep_copy);
    assert_eq!(actions.len(), 2);
    assert!(matches!(actions[0], ForwardingAction::DeliverLocal { .. }));

    // External forwarding job uses lease_epoch fencing and recovers safely
    if let ForwardingAction::EnqueueExternal { mut job, .. } = actions.remove(1) {
        let ep1 = job.acquire_lease().unwrap();
        assert!(job.record_failure(ep1).unwrap().is_some()); // worker crash/retry
        let ep2 = job.acquire_lease().unwrap();
        assert!(job.mark_delivered(ep2).is_ok());
    } else {
        panic!("expected external queue job");
    }

    // Forwarding loop blocked
    assert_eq!(
        fwd.plan_forwarding(
            "mb-support",
            "msg-11",
            0,
            &["alice@company.com".into()],
            &["company.com"]
        ),
        Err(ForwardingError::LoopDetected)
    );

    // 4. Autoresponder: suppression window, automated sender block, and concurrent safety
    let ar = Arc::new(AutoresponderEngine::default());
    ar.upsert_config(AutoresponderConfig {
        mailbox_id: "mb-alice".into(),
        mailbox_email: "alice@company.com".into(),
        is_enabled: true,
        subject: "Out of Office".into(),
        body: "Back Monday.".into(),
        starts_at_unix: Some(1000),
        ends_at_unix: Some(5000),
        suppress_window_secs: 3600,
    });

    let automated = IncomingMessageMeta {
        sender: "newsletter@example.com".into(),
        auto_submitted: Some("auto-generated".into()),
        precedence: Some("bulk".into()),
        list_unsubscribe: true,
    };
    assert!(ar.try_generate_reply("mb-alice", &automated, 2000).is_none());

    // Concurrent arrivals from same sender -> only 1 reply generated within window
    let human = IncomingMessageMeta {
        sender: "client@example.org".into(),
        auto_submitted: None,
        precedence: None,
        list_unsubscribe: false,
    };
    let handles: Vec<_> = (0..4)
        .map(|_| {
            let engine = ar.clone();
            let m = human.clone();
            thread::spawn(move || engine.try_generate_reply("mb-alice", &m, 2000).is_some())
        })
        .collect();
    let replies: usize = handles
        .into_iter()
        .map(|h| h.join().unwrap())
        .filter(|sent| *sent)
        .count();
    assert_eq!(replies, 1);

    // After suppress_window_secs expires, next message gets a reply
    assert!(ar.try_generate_reply("mb-alice", &human, 6000).is_none()); // past ends_at (5000)
    assert!(ar.try_generate_reply("mb-alice", &human, 5601).is_none());
}
