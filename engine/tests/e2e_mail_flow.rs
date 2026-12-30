use std::fs;
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use pingdart_mail_engine::auth::{
    constant_time_eq, AuthService, DomainStatus, InMemoryMailboxStore, MailboxAuthRecord,
    MailboxStatus, PasswordVerifier,
};
use pingdart_mail_engine::delivery::{DeliveryPipeline, InMemoryMessageStorage};
use pingdart_mail_engine::dkim::{
    verify_signed_message, DkimAlgorithm, KeyLifecycleState, SigningKey,
};
use pingdart_mail_engine::mailbox_sync::{process_outbound_job, UidMailboxSync};
use pingdart_mail_engine::queue::{DeliveryStatus, QueueJob};
use pingdart_mail_engine::quota::{QuotaAccount, QuotaService};
use pingdart_mail_engine::smtp::SmtpSession;

struct TestVerifier;
impl PasswordVerifier for TestVerifier {
    fn verify(&self, stored_hash: &str, candidate: &str) -> bool {
        constant_time_eq(stored_hash.as_bytes(), candidate.as_bytes())
    }
}

fn gen_rsa_keypair() -> (String, String) {
    let priv_path = std::env::temp_dir().join(format!("e2e_priv_{}.pem", std::process::id()));
    let pub_path = std::env::temp_dir().join(format!("e2e_pub_{}.pem", std::process::id()));
    Command::new("openssl")
        .args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out"])
        .arg(&priv_path)
        .output()
        .unwrap();
    Command::new("openssl")
        .args(["pkey", "-in"])
        .arg(&priv_path)
        .arg("-pubout")
        .arg("-out")
        .arg(&pub_path)
        .output()
        .unwrap();
    let priv_pem = fs::read_to_string(&priv_path).unwrap();
    let pub_pem = fs::read_to_string(&pub_path).unwrap();
    let _ = fs::remove_file(&priv_path);
    let _ = fs::remove_file(&pub_path);
    (priv_pem, pub_pem)
}

#[test]
fn end_to_end_inbound_uid_sync_reply_dkim_and_bounce_flow() {
    let quota = Arc::new(QuotaService::new(1024 * 1024));
    quota.upsert_account(QuotaAccount {
        mailbox_id: "mb-alice".into(),
        quota_bytes: 100_000,
        used_bytes: 0,
        reserved_bytes: 0,
        message_count: 0,
        is_suspended: false,
    });
    let storage = Arc::new(InMemoryMessageStorage::default());
    let pipeline = DeliveryPipeline::new(quota.clone(), storage.clone());

    let sync = UidMailboxSync::default();
    sync.init_folder("INBOX", 4242);
    sync.init_folder("Trash", 4243);

    // 1. Inbound external email -> INBOX with UID 1 and UIDVALIDITY 4242
    let inbound_raw = b"From: bob@external.org\r\nTo: alice@company.com\r\nSubject: Project\r\n\r\nHello Alice!\r\n";
    let msg1 = sync
        .deliver_inbound(
            &pipeline,
            "mb-alice",
            "INBOX",
            "msg-in-1",
            "<ext-1@external.org>",
            None,
            vec![],
            inbound_raw,
        )
        .unwrap();
    assert_eq!(msg1.imap_uid, 1);
    assert_eq!(sync.folder_state("INBOX").unwrap().uid_validity, 4242);

    // 2. Move to Trash & Restore to original folder (INBOX) -> UIDVALIDITY preserved, no quota double-count
    let trashed = sync.move_to_folder(&pipeline, "msg-in-1", "Trash", true).unwrap();
    assert_eq!(trashed.folder, "Trash");
    let restored = sync.restore_from_trash(&pipeline, "msg-in-1").unwrap();
    assert_eq!(restored.folder, "INBOX");
    assert_eq!(restored.imap_uid, 2);
    assert_eq!(quota.get_account("mb-alice").unwrap().used_bytes, inbound_raw.len() as u64);

    // 3. Reply threading + Outbound Queue + DKIM signing + verification
    let store = Arc::new(InMemoryMailboxStore::default());
    store.upsert(MailboxAuthRecord {
        id: "mb-alice".into(),
        email: "alice@company.com".into(),
        domain: "company.com".into(),
        domain_status: DomainStatus::Ready,
        domain_receiving_enabled: true,
        mailbox_status: MailboxStatus::Active,
        password_hash: "pass123".into(),
        credential_version: 1,
    });
    let auth = Arc::new(AuthService::new(store, Arc::new(TestVerifier), 5, Duration::from_secs(60)));
    let mut smtp = SmtpSession::new(auth, "10.0.0.5");
    assert_eq!(smtp.auth_plain("alice@company.com", "pass123").code, 235);

    let reply_raw = "From: alice@company.com\r\nTo: bob@external.org\r\nSubject: Re: Project\r\nMessage-ID: <reply-1@company.com>\r\nIn-Reply-To: <ext-1@external.org>\r\n\r\nGot it, thanks!\r\n";
    let (priv_pem, pub_pem) = gen_rsa_keypair();
    let dkim_key = SigningKey {
        domain: "company.com".into(),
        selector: "default".into(),
        algorithm: DkimAlgorithm::Rsa2048,
        state: KeyLifecycleState::Active,
        private_key_pem: priv_pem,
    };

    let mut job = QueueJob {
        id: "q-reply-1".into(),
        attempts: 0,
        max_attempts: 1,
        lease_epoch: 0,
        status: DeliveryStatus::Pending,
    };
    let dkim_hdr = process_outbound_job(&mut job, Some(&dkim_key), reply_raw, true).unwrap();
    assert_eq!(job.status, DeliveryStatus::Delivered);
    assert!(verify_signed_message(DkimAlgorithm::Rsa2048, &pub_pem, &dkim_hdr, reply_raw).unwrap());

    // 4. Permanent 5xx bounce transitions queue job to DeadLetter
    let mut bounce_job = QueueJob {
        id: "q-bounce-1".into(),
        attempts: 0,
        max_attempts: 1,
        lease_epoch: 0,
        status: DeliveryStatus::Pending,
    };
    assert!(process_outbound_job(&mut bounce_job, Some(&dkim_key), reply_raw, false).is_err());
    assert_eq!(bounce_job.status, DeliveryStatus::DeadLetter);
}
