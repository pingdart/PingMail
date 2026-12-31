use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::password_hash::SaltString;
use argon2::{Argon2, PasswordHasher};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use pingdart_mail_engine::db::EngineDb;
use pingdart_mail_engine::imap_pop3_server::{spawn_imap_listener, spawn_pop3_listener};
use pingdart_mail_engine::outbound::{process_job, OutboundConfig, RateTracker};
use pingdart_mail_engine::smtp_server::{spawn_smtp_listener, SmtpMode};
use ed25519_dalek::pkcs8::EncodePrivateKey;
use ed25519_dalek::SigningKey;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

fn setup_test_db(tmp: &std::path::Path, master_key: &str) -> (EngineDb, String, String, String) {
    let db_path = tmp.join("test.sqlite");
    let mail_root = tmp.join("mail");
    fs::create_dir_all(&mail_root).unwrap();
    let conn = Connection::open(&db_path).unwrap();
    conn.execute_batch(
        "
        CREATE TABLE domains (id TEXT PRIMARY KEY, domain TEXT NOT NULL, status TEXT NOT NULL);
        CREATE TABLE dkim_keys (id TEXT PRIMARY KEY, domain_id TEXT NOT NULL, selector TEXT NOT NULL, algorithm TEXT NOT NULL, private_key_path TEXT NOT NULL, is_active INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE mailboxes (id TEXT PRIMARY KEY, domain_id TEXT NOT NULL, email TEXT NOT NULL, password_hash TEXT NOT NULL, quota_mb INTEGER NOT NULL, status TEXT NOT NULL);
        CREATE TABLE mailbox_aliases (id TEXT PRIMARY KEY, mailbox_id TEXT NOT NULL, alias_email TEXT NOT NULL);
        CREATE TABLE mailbox_usage (mailbox_id TEXT PRIMARY KEY, used_bytes INTEGER NOT NULL DEFAULT 0, message_count INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE mail_folders (id TEXT PRIMARY KEY, mailbox_id TEXT NOT NULL, name TEXT NOT NULL, uid_validity INTEGER NOT NULL, uid_next INTEGER NOT NULL DEFAULT 1, sync_cursor INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE messages (id TEXT PRIMARY KEY, mailbox_id TEXT NOT NULL, folder_id TEXT NOT NULL, imap_uid INTEGER NOT NULL, message_id_header TEXT NOT NULL, trace_id TEXT NOT NULL, delivery_engine TEXT NOT NULL DEFAULT 'rust', from_addr TEXT NOT NULL, subject TEXT NOT NULL, snippet TEXT NOT NULL, blob_path TEXT NOT NULL, size_bytes INTEGER NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE mail_queue (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, recipient TEXT NOT NULL, trace_id TEXT NOT NULL, delivery_engine TEXT NOT NULL DEFAULT 'rust', status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5, lease_epoch INTEGER NOT NULL DEFAULT 0, worker_id TEXT NULL, locked_at TEXT NULL, lock_expires_at TEXT NULL, next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_error TEXT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE audit_logs (id TEXT PRIMARY KEY, actor_id TEXT NULL, action TEXT NOT NULL, target_type TEXT NULL, target_id TEXT NULL, metadata TEXT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        ",
    )
    .unwrap();

    let domain_id = "dom-1".to_string();
    let mb_id = "mb-alice".to_string();
    let inbox_id = "fld-inbox".to_string();
    let sent_id = "fld-sent".to_string();

    let salt = SaltString::from_b64("c2FsdHNhbHRzYWx0c2FsdA").unwrap();
    let pw_hash = Argon2::default()
        .hash_password(b"StrongPass123!", &salt)
        .unwrap()
        .to_string();

    conn.execute("INSERT INTO domains (id, domain, status) VALUES (?1, 'example.com', 'ready')", params![&domain_id]).unwrap();
    conn.execute("INSERT INTO mailboxes (id, domain_id, email, password_hash, quota_mb, status) VALUES (?1, ?2, 'alice@example.com', ?3, 5120, 'active')", params![&mb_id, &domain_id, &pw_hash]).unwrap();
    conn.execute("INSERT INTO mailbox_usage (mailbox_id, used_bytes, message_count) VALUES (?1, 0, 0)", params![&mb_id]).unwrap();
    conn.execute("INSERT INTO mail_folders (id, mailbox_id, name, uid_validity, uid_next) VALUES (?1, ?2, 'INBOX', 100, 1)", params![&inbox_id, &mb_id]).unwrap();
    conn.execute("INSERT INTO mail_folders (id, mailbox_id, name, uid_validity, uid_next) VALUES (?1, ?2, 'Sent', 101, 1)", params![&sent_id, &mb_id]).unwrap();

    // Generate and encrypt Ed25519 DKIM key
    let signing_key = SigningKey::from_bytes(&[9u8; 32]);
    let pem = signing_key.to_pkcs8_pem(Default::default()).unwrap();
    let key_hash = Sha256::digest(master_key.as_bytes());
    let cipher = Aes256Gcm::new_from_slice(&key_hash).unwrap();
    let iv = [7u8; 12];
    let aad = format!("{domain_id}:s1:ed25519");
    let enc = cipher.encrypt(Nonce::from_slice(&iv), Payload { msg: pem.as_bytes(), aad: aad.as_bytes() }).unwrap();
    let split_at = enc.len() - 16;
    let payload_str = format!("{}:{}:{}", B64.encode(iv), B64.encode(&enc[split_at..]), B64.encode(&enc[..split_at]));
    conn.execute("INSERT INTO dkim_keys (id, domain_id, selector, algorithm, private_key_path, is_active) VALUES ('dk1', ?1, 's1', 'ed25519', ?2, 1)", params![&domain_id, &payload_str]).unwrap();

    let db = EngineDb::from_sqlite_conn(conn, mail_root, Some(master_key.to_string()));
    (db, domain_id, mb_id, sent_id)
}

fn pick_free_port() -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    l.local_addr().unwrap().port()
}

fn spawn_fake_smtp_sink(mode_code: u16) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let received = Arc::new(Mutex::new(Vec::new()));
    let rec_c = received.clone();

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let rec_cc = rec_c.clone();
            thread::spawn(move || {
                let mut reader = BufReader::new(stream);
                let _ = reader.get_mut().write_all(b"220 fake-mx.remote.test ESMTP\r\n");
                let mut in_data = false;
                let mut msg = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 {
                        break;
                    }
                    if in_data {
                        if line.trim_end_matches(['\r', '\n']) == "." {
                            in_data = false;
                            rec_cc.lock().unwrap().push(msg.clone());
                            msg.clear();
                            let _ = reader.get_mut().write_all(b"250 2.0.0 Ok\r\n");
                        } else {
                            msg.push_str(&line);
                        }
                        continue;
                    }
                    let u = line.trim().to_ascii_uppercase();
                    if u.starts_with("EHLO") || u.starts_with("HELO") {
                        let _ = reader.get_mut().write_all(b"250-fake-mx.remote.test\r\n250 OK\r\n");
                    } else if u.starts_with("MAIL FROM:") {
                        let _ = reader.get_mut().write_all(b"250 2.1.0 Ok\r\n");
                    } else if u.starts_with("RCPT TO:") {
                        if mode_code == 451 {
                            let _ = reader.get_mut().write_all(b"451 4.3.0 Temporary failure\r\n");
                        } else if mode_code == 550 {
                            let _ = reader.get_mut().write_all(b"550 5.1.1 User unknown\r\n");
                        } else {
                            let _ = reader.get_mut().write_all(b"250 2.1.5 Ok\r\n");
                        }
                    } else if u == "DATA" {
                        in_data = true;
                        let _ = reader.get_mut().write_all(b"354 Start mail input\r\n");
                    } else if u == "QUIT" {
                        let _ = reader.get_mut().write_all(b"221 Bye\r\n");
                        break;
                    }
                }
            });
        }
    });

    (addr, received)
}

#[test]
fn phase2_outbound_dkim_retry_and_bounce_with_fake_smtp_sink() {
    let tmp = std::env::temp_dir().join(format!("pingmail-e2e-p2-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&tmp).unwrap();
    let (db, _dom, mb_id, _sent_id) = setup_test_db(&tmp, "test-dkim-master-key-123456");

    let raw_eml = b"From: alice@example.com\r\nTo: bob@remote.test\r\nSubject: Outbound Test\r\nDate: Thu, 31 Dec 2026 07:00:00 +0000\r\nMessage-ID: <m1@example.com>\r\n\r\nHello remote!";

    // 1. Successful delivery + DKIM signature
    let (ok_addr, ok_msgs) = spawn_fake_smtp_sink(250);
    let q_ok = db.enqueue_external_message(&mb_id, "dom-1", "alice@example.com", "bob@remote.test", "Outbound Test", "tr-ok", raw_eml, "rust").unwrap();
    let job_ok = db.claim_next_pending_job("w1").unwrap().unwrap();
    assert_eq!(job_ok.id, q_ok);
    let cfg_ok = OutboundConfig { hostname: "mail.example.com".into(), smtp_port: 25, mx_override: Some(ok_addr), enable_starttls: false, base_backoff_secs: 10 };
    process_job(&db, &cfg_ok, &RateTracker::default_test(), &job_ok);

    let captured = ok_msgs.lock().unwrap();
    assert_eq!(captured.len(), 1);
    assert!(captured[0].contains("DKIM-Signature: v=1; a=ed25519-sha256;"), "Missing DKIM signature: {}", captured[0]);
    assert!(captured[0].contains("Hello remote!"));

    // 2. 4xx temporary failure -> retry
    let (tmp_addr, _) = spawn_fake_smtp_sink(451);
    let q_retry = db.enqueue_external_message(&mb_id, "dom-1", "alice@example.com", "bob@remote.test", "Retry Test", "tr-retry", raw_eml, "rust").unwrap();
    let job_retry = db.claim_next_pending_job("w1").unwrap().unwrap();
    let cfg_retry = OutboundConfig { hostname: "mail.example.com".into(), smtp_port: 25, mx_override: Some(tmp_addr), enable_starttls: false, base_backoff_secs: 10 };
    process_job(&db, &cfg_retry, &RateTracker::default_test(), &job_retry);

    // 3. 5xx permanent failure -> DLQ + bounce DSN in Alice's INBOX
    let (perm_addr, _) = spawn_fake_smtp_sink(550);
    let q_dlq = db.enqueue_external_message(&mb_id, "dom-1", "alice@example.com", "nobody@remote.test", "Bounce Test", "tr-bounce", raw_eml, "rust").unwrap();
    // Note: q_retry has next_attempt_at in future (+10s), so claim picks q_dlq
    let job_dlq = db.claim_next_pending_job("w1").unwrap().unwrap();
    assert_eq!(job_dlq.id, q_dlq);
    let cfg_dlq = OutboundConfig { hostname: "mail.example.com".into(), smtp_port: 25, mx_override: Some(perm_addr), enable_starttls: false, base_backoff_secs: 10 };
    process_job(&db, &cfg_dlq, &RateTracker::default_test(), &job_dlq);

    let inbox_msgs = db.list_folder_messages(&mb_id, "INBOX");
    assert!(inbox_msgs.iter().any(|m| m.subject.contains("Undelivered Mail Returned to Sender")));

    // Verify queue statuses
    if let pingdart_mail_engine::db::DbBackend::Sqlite(lock) = &db.backend {
        let c = lock.lock().unwrap();
        let st_ok: String = c.query_row("SELECT status FROM mail_queue WHERE id = ?1", params![q_ok], |r| r.get(0)).unwrap();
        let st_retry: String = c.query_row("SELECT status FROM mail_queue WHERE id = ?1", params![q_retry], |r| r.get(0)).unwrap();
        let st_dlq: String = c.query_row("SELECT status FROM mail_queue WHERE id = ?1", params![q_dlq], |r| r.get(0)).unwrap();
        assert_eq!(st_ok, "delivered");
        assert_eq!(st_retry, "pending");
        assert_eq!(st_dlq, "dlq");
    }

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn phase3_and_4_inbound_submission_imap_and_pop3_live_listeners() {
    let tmp = std::env::temp_dir().join(format!("pingmail-e2e-p34-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&tmp).unwrap();
    let (db, _dom, mb_id, _sent_id) = setup_test_db(&tmp, "test-dkim-master-key-123456");

    let running = Arc::new(AtomicBool::new(true));
    let failed = Arc::new(Mutex::new(Vec::new()));

    let p_in = pick_free_port();
    let p_sub = pick_free_port();
    let p_imap = pick_free_port();
    let p_pop3 = pick_free_port();

    spawn_smtp_listener("in", format!("127.0.0.1:{p_in}"), SmtpMode::Inbound, "mail.example.com".into(), db.clone(), None, running.clone(), failed.clone());
    spawn_smtp_listener("sub", format!("127.0.0.1:{p_sub}"), SmtpMode::SubmissionStartTls, "mail.example.com".into(), db.clone(), None, running.clone(), failed.clone());
    spawn_imap_listener("imap", format!("127.0.0.1:{p_imap}"), false, db.clone(), None, running.clone(), failed.clone());
    spawn_pop3_listener("pop3", format!("127.0.0.1:{p_pop3}"), false, db.clone(), None, running.clone(), failed.clone());
    thread::sleep(Duration::from_millis(100));
    assert!(failed.lock().unwrap().is_empty());

    // 1. Inbound SMTP: deliver to alice@example.com, reject unknown & open relay
    {
        let mut s = TcpStream::connect(format!("127.0.0.1:{p_in}")).unwrap();
        let mut r = BufReader::new(s.try_clone().unwrap());
        let mut buf = String::new();
        r.read_line(&mut buf).unwrap();
        assert!(buf.starts_with("220"));
        s.write_all(b"EHLO sender.test\r\n").unwrap();
        loop { buf.clear(); r.read_line(&mut buf).unwrap(); if buf.starts_with("250 ") { break; } }
        s.write_all(b"MAIL FROM:<ext@other.test>\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("250"));
        // Open relay rejected
        s.write_all(b"RCPT TO:<victim@external.org>\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("550"));
        // Unknown local user rejected
        s.write_all(b"RCPT TO:<nobody@example.com>\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("550"));
        // Valid local recipient accepted
        s.write_all(b"RCPT TO:<alice@example.com>\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("250"));
        s.write_all(b"DATA\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("354"));
        s.write_all(b"Subject: Inbound Live\r\n\r\nHello Alice!\r\n.\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("250"));
        s.write_all(b"QUIT\r\n").unwrap();
    }

    // 2. Submission SMTP: unauth rejected, AUTH PLAIN accepted
    {
        let mut s = TcpStream::connect(format!("127.0.0.1:{p_sub}")).unwrap();
        let mut r = BufReader::new(s.try_clone().unwrap());
        let mut buf = String::new();
        r.read_line(&mut buf).unwrap();
        s.write_all(b"MAIL FROM:<alice@example.com>\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap();
        assert!(buf.starts_with("530")); // Auth required!

        let auth_b64 = B64.encode(b"\0alice@example.com\0StrongPass123!");
        s.write_all(format!("AUTH PLAIN {auth_b64}\r\n").as_bytes()).unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap();
        assert!(buf.starts_with("235"));
        s.write_all(b"QUIT\r\n").unwrap();
    }

    // 3. IMAP: bad auth rejected, LOGIN + LIST + SELECT + FETCH + STORE \Seen
    {
        let mut s = TcpStream::connect(format!("127.0.0.1:{p_imap}")).unwrap();
        let mut r = BufReader::new(s.try_clone().unwrap());
        let mut buf = String::new();
        r.read_line(&mut buf).unwrap();
        s.write_all(b"a1 LOGIN alice@example.com WrongPass\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("a1 NO"));

        s.write_all(b"a2 LOGIN alice@example.com StrongPass123!\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("a2 OK"));

        s.write_all(b"a3 LIST \"\" \"*\"\r\n").unwrap();
        let mut list_out = String::new();
        loop { buf.clear(); r.read_line(&mut buf).unwrap(); list_out.push_str(&buf); if buf.starts_with("a3 ") { break; } }
        assert!(list_out.contains("INBOX"));

        s.write_all(b"a4 SELECT INBOX\r\n").unwrap();
        let mut sel_out = String::new();
        loop { buf.clear(); r.read_line(&mut buf).unwrap(); sel_out.push_str(&buf); if buf.starts_with("a4 ") { break; } }
        assert!(sel_out.contains("1 EXISTS"));

        s.write_all(b"a5 FETCH 1 (FLAGS BODY[])\r\n").unwrap();
        let mut fetch_out = String::new();
        loop {
            buf.clear();
            r.read_line(&mut buf).unwrap();
            fetch_out.push_str(&buf);
            if buf.starts_with("a5 OK") { break; }
        }
        assert!(fetch_out.contains("Hello Alice!"));

        s.write_all(b"a6 STORE 1 +FLAGS (\\Seen)\r\n").unwrap();
        loop { buf.clear(); r.read_line(&mut buf).unwrap(); if buf.starts_with("a6 ") { break; } }
        assert!(db.list_folder_messages(&mb_id, "INBOX")[0].is_read);
        s.write_all(b"a7 LOGOUT\r\n").unwrap();
    }

    // 4. POP3: USER/PASS + STAT + LIST + RETR
    {
        let mut s = TcpStream::connect(format!("127.0.0.1:{p_pop3}")).unwrap();
        let mut r = BufReader::new(s.try_clone().unwrap());
        let mut buf = String::new();
        r.read_line(&mut buf).unwrap();
        s.write_all(b"USER alice@example.com\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("+OK"));
        s.write_all(b"PASS StrongPass123!\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("+OK"));
        s.write_all(b"STAT\r\n").unwrap();
        buf.clear(); r.read_line(&mut buf).unwrap(); assert!(buf.starts_with("+OK 1 "));
        s.write_all(b"RETR 1\r\n").unwrap();
        let mut retr = String::new();
        loop { buf.clear(); r.read_line(&mut buf).unwrap(); retr.push_str(&buf); if buf.trim_end_matches(['\r', '\n']) == "." { break; } }
        assert!(retr.contains("Hello Alice!"));
        s.write_all(b"QUIT\r\n").unwrap();
    }

    running.store(false, Ordering::SeqCst);
    let _ = fs::remove_dir_all(&tmp);
}
