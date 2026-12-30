use std::sync::Arc;
use std::thread;
use std::time::Duration;

use pingdart_mail_engine::auth::{
    constant_time_eq, AuthError, AuthService, DomainStatus, InMemoryMailboxStore,
    MailboxAuthRecord, MailboxStatus, PasswordVerifier,
};
use pingdart_mail_engine::imap::{ImapSession, ImapState};
use pingdart_mail_engine::pop3::{Pop3Session, Pop3State};
use pingdart_mail_engine::smtp::SmtpSession;

struct PhcPrefixVerifier;

impl PasswordVerifier for PhcPrefixVerifier {
    fn verify(&self, stored_hash: &str, candidate_password: &str) -> bool {
        let Some(expected) = stored_hash.strip_prefix("$argon2id$v=19$test$") else {
            return false;
        };
        constant_time_eq(expected.as_bytes(), candidate_password.as_bytes())
    }
}

fn sample_record(
    email: &str,
    password: &str,
    mailbox_status: MailboxStatus,
    domain_status: DomainStatus,
    domain_receiving_enabled: bool,
) -> MailboxAuthRecord {
    MailboxAuthRecord {
        id: "mb-1".into(),
        email: email.into(),
        domain: "company.com".into(),
        domain_status,
        domain_receiving_enabled,
        mailbox_status,
        password_hash: format!("$argon2id$v=19$test${}", password),
        credential_version: 1,
    }
}

#[test]
fn protocol_authentication_and_lifecycle_suite() {
    let store = Arc::new(InMemoryMailboxStore::default());
    let verifier = Arc::new(PhcPrefixVerifier);
    let auth = Arc::new(AuthService::new(
        store.clone(),
        verifier,
        3,
        Duration::from_secs(60),
    ));

    store.upsert(sample_record(
        "alice@company.com",
        "correct-pass-123",
        MailboxStatus::Active,
        DomainStatus::Ready,
        true,
    ));

    // 1. Correct password succeeds (case-insensitive normalization)
    assert!(auth
        .authenticate("10.0.0.1", " Alice@Company.COM ", "correct-pass-123")
        .is_ok());

    // 2. Incorrect password rejected
    assert_eq!(
        auth.authenticate("10.0.0.2", "alice@company.com", "wrong-pass"),
        Err(AuthError::Rejected)
    );

    // 3. Suspended mailbox rejected
    store.upsert(sample_record(
        "suspended@company.com",
        "pass-123",
        MailboxStatus::Suspended,
        DomainStatus::Ready,
        true,
    ));
    assert_eq!(
        auth.authenticate("10.0.0.3", "suspended@company.com", "pass-123"),
        Err(AuthError::Rejected)
    );

    // 4. Disabled / suspended domain rejected
    store.upsert(sample_record(
        "disabled@company.com",
        "pass-123",
        MailboxStatus::Active,
        DomainStatus::Suspended,
        false,
    ));
    assert_eq!(
        auth.authenticate("10.0.0.4", "disabled@company.com", "pass-123"),
        Err(AuthError::Rejected)
    );

    // 5. SMTP AUTH & Open-relay prevention
    let mut smtp_unauthed = SmtpSession::new(auth.clone(), "198.51.100.1");
    assert_eq!(smtp_unauthed.mail_from("anyone@company.com").code, 250);
    assert_eq!(smtp_unauthed.rcpt_to("victim@gmail.com", false).code, 530);

    let mut smtp_authed = SmtpSession::new(auth.clone(), "198.51.100.2");
    assert_eq!(smtp_authed.auth_plain("alice@company.com", "correct-pass-123").code, 235);
    assert_eq!(smtp_authed.authenticated_user(), Some("alice@company.com"));
    assert_eq!(smtp_authed.mail_from("alice@company.com").code, 250);
    assert_eq!(smtp_authed.rcpt_to("bob@gmail.com", false).code, 250);

    // 6. IMAP authentication
    let mut imap = ImapSession::new(auth.clone(), "198.51.100.3");
    assert_eq!(imap.select("A1", "INBOX").status, "BAD");
    assert_eq!(imap.login("A2", "alice@company.com", "correct-pass-123").status, "OK");
    assert!(matches!(imap.state(), ImapState::Authenticated(_)));
    assert_eq!(imap.select("A3", "INBOX").status, "OK");

    // 7. POP3 authentication
    let mut pop3 = Pop3Session::new(auth.clone(), "198.51.100.4");
    assert!(!pop3.stat().ok);
    assert!(pop3.user("alice@company.com").ok);
    assert!(pop3.pass("correct-pass-123").ok);
    assert!(matches!(pop3.state(), Pop3State::Transaction(_)));
    assert!(pop3.stat().ok);

    // 8. Password changed + cache invalidation + concurrent reads
    let mut updated = sample_record(
        "alice@company.com",
        "new-pass-456",
        MailboxStatus::Active,
        DomainStatus::Ready,
        true,
    );
    updated.credential_version = 2;
    store.upsert(updated);
    auth.invalidate("alice@company.com");

    let handles: Vec<_> = (0..4)
        .map(|i| {
            let a = auth.clone();
            thread::spawn(move || {
                let ip = format!("10.1.0.{}", i);
                assert_eq!(
                    a.authenticate(&ip, "alice@company.com", "correct-pass-123"),
                    Err(AuthError::Rejected)
                );
                assert!(a
                    .authenticate(&ip, "alice@company.com", "new-pass-456")
                    .is_ok());
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }

    // 9. Brute-force rate limiting
    for _ in 0..3 {
        assert_eq!(
            auth.authenticate("203.0.113.99", "alice@company.com", "bad"),
            Err(AuthError::Rejected)
        );
    }
    assert_eq!(
        auth.authenticate("203.0.113.99", "alice@company.com", "new-pass-456"),
        Err(AuthError::RateLimited)
    );
}
