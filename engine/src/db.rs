use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Argon2, PasswordHash, PasswordVerifier};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use mysql::prelude::*;
use mysql::{Opts, OptsBuilder, Pool, PoolConstraints, PoolOpts};
use rusqlite::{params, Connection};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, Default)]
struct RuntimeConfigFile {
    db_driver: Option<String>,
    mysql_host: Option<String>,
    mysql_port: Option<u16>,
    mysql_database: Option<String>,
    mysql_user: Option<String>,
    mysql_password: Option<String>,
    #[allow(dead_code)]
    mysql_ssl: Option<bool>,
    sqlite_path: Option<String>,
}

#[derive(Debug, Clone)]
pub struct EngineDbConfig {
    pub driver: String, // "auto" | "mysql" | "sqlite"
    pub mysql_url: Option<String>,
    pub mysql_host: String,
    pub mysql_port: u16,
    pub mysql_database: String,
    pub mysql_user: String,
    pub mysql_password: String,
    pub sqlite_path: PathBuf,
    pub mail_root: PathBuf,
    pub dkim_master_key: Option<String>,
}

impl EngineDbConfig {
    pub fn load() -> Self {
        let mut cfg_file = RuntimeConfigFile::default();
        let candidates = [
            env::var("RUNTIME_CONFIG_PATH").ok(),
            Some("data/runtime-config.json".to_string()),
            Some("../web/data/runtime-config.json".to_string()),
        ];
        for cand in candidates.into_iter().flatten() {
            let p = PathBuf::from(&cand);
            if p.exists() {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(parsed) = serde_json::from_str::<RuntimeConfigFile>(&raw) {
                        cfg_file = parsed;
                        break;
                    }
                }
            }
        }

        let driver = env::var("DB_DRIVER")
            .ok()
            .or(cfg_file.db_driver)
            .unwrap_or_else(|| "auto".to_string());
        let mysql_url = env::var("MYSQL_URL").ok().filter(|s| !s.is_empty());
        let mysql_host = env::var("MYSQL_HOST")
            .ok()
            .or(cfg_file.mysql_host)
            .unwrap_or_else(|| "127.0.0.1".to_string());
        let mysql_port = env::var("MYSQL_PORT")
            .ok()
            .and_then(|s| s.parse().ok())
            .or(cfg_file.mysql_port)
            .unwrap_or(3306);
        let mysql_database = env::var("MYSQL_DATABASE")
            .ok()
            .or(cfg_file.mysql_database)
            .unwrap_or_else(|| "pingdart_mail".to_string());
        let mysql_user = env::var("MYSQL_USER")
            .ok()
            .or(cfg_file.mysql_user)
            .unwrap_or_else(|| "pingdart".to_string());
        let mysql_password = env::var("MYSQL_PASSWORD")
            .ok()
            .or(cfg_file.mysql_password)
            .unwrap_or_default();

        let default_sqlite = if Path::new("../web/data/pingmail.sqlite").exists() {
            PathBuf::from("../web/data/pingmail.sqlite")
        } else {
            PathBuf::from("data/pingmail.sqlite")
        };
        let sqlite_path = env::var("SQLITE_PATH")
            .ok()
            .or(cfg_file.sqlite_path)
            .map(PathBuf::from)
            .unwrap_or(default_sqlite);

        let default_mail = if Path::new("../web/data/mail").exists() {
            PathBuf::from("../web/data/mail")
        } else if Path::new("/data/mail").exists() {
            PathBuf::from("/data/mail")
        } else {
            PathBuf::from("data/mail")
        };
        let mail_root = env::var("MAIL_DATA_DIR")
            .ok()
            .map(PathBuf::from)
            .unwrap_or(default_mail);

        let dkim_master_key = env::var("DKIM_MASTER_KEY").ok().filter(|s| s.len() >= 16);

        Self {
            driver,
            mysql_url,
            mysql_host,
            mysql_port,
            mysql_database,
            mysql_user,
            mysql_password,
            sqlite_path,
            mail_root,
            dkim_master_key,
        }
    }
}

#[derive(Clone)]
pub enum DbBackend {
    Mysql(Pool),
    Sqlite(Arc<Mutex<Connection>>),
}

#[derive(Debug, Clone)]
pub struct OutboundQueueJob {
    pub id: String,
    pub message_id: String,
    pub recipient: String,
    pub trace_id: String,
    pub attempts: u32,
    pub max_attempts: u32,
    pub sender_mailbox_id: String,
    pub from_addr: String,
    pub subject: String,
    pub blob_path: String,
}

#[derive(Debug, Clone)]
pub struct ActiveDkimKey {
    pub domain_id: String,
    pub selector: String,
    pub algorithm: String,
    pub private_key_pem: String,
}

#[derive(Debug, Clone)]
pub struct AuthMailbox {
    pub id: String,
    pub domain_id: String,
    pub email: String,
}

#[derive(Debug, Clone)]
pub struct FolderRecord {
    pub id: String,
    pub name: String,
    pub uid_validity: u32,
    pub uid_next: u32,
}

#[derive(Debug, Clone)]
pub struct MessageRecord {
    pub id: String,
    pub imap_uid: u32,
    pub from_addr: String,
    pub subject: String,
    pub blob_path: String,
    pub size_bytes: u64,
    pub is_read: bool,
    pub received_at: String,
}

#[derive(Clone)]
pub struct EngineDb {
    pub backend: DbBackend,
    pub mail_root: PathBuf,
    pub dkim_master_key: Option<String>,
}

impl EngineDb {
    pub fn connect(cfg: &EngineDbConfig) -> Result<Self, String> {
        let try_mysql = cfg.driver == "mysql" || cfg.driver == "auto";
        if try_mysql {
            let opts_res: Result<Opts, String> = if let Some(url) = &cfg.mysql_url {
                Opts::from_url(url).map_err(|e| format!("Invalid MYSQL_URL: {e}"))
            } else {
                let pool_opts = PoolOpts::default()
                    .with_constraints(PoolConstraints::new(1, 4).expect("valid pool constraints"));
                let builder = OptsBuilder::new()
                    .ip_or_hostname(Some(cfg.mysql_host.clone()))
                    .tcp_port(cfg.mysql_port)
                    .db_name(Some(cfg.mysql_database.clone()))
                    .user(Some(cfg.mysql_user.clone()))
                    .pass(Some(cfg.mysql_password.clone()))
                    .pool_opts(pool_opts);
                Ok(Opts::from(builder))
            };
            let mysql_err;
            match opts_res {
                Ok(opts) => match Pool::new(opts) {
                    Ok(pool) => match pool.get_conn() {
                        Ok(mut conn) => match conn.query_drop("SELECT 1") {
                            Ok(()) => {
                                return Ok(Self {
                                    backend: DbBackend::Mysql(pool),
                                    mail_root: cfg.mail_root.clone(),
                                    dkim_master_key: cfg.dkim_master_key.clone(),
                                });
                            }
                            Err(e) => mysql_err = format!("SELECT 1 failed: {e}"),
                        },
                        Err(e) => mysql_err = format!("get_conn failed: {e}"),
                    },
                    Err(e) => mysql_err = format!("Pool::new failed: {e}"),
                },
                Err(e) => mysql_err = e,
            }
            if cfg.driver == "mysql" {
                return Err(format!("Configured for MySQL but failed to connect: {mysql_err}"));
            }
        }

        if let Some(parent) = cfg.sqlite_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let conn = Connection::open(&cfg.sqlite_path)
            .map_err(|e| format!("Failed to open SQLite {:?}: {e}", cfg.sqlite_path))?;
        let _ = conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
        Ok(Self {
            backend: DbBackend::Sqlite(Arc::new(Mutex::new(conn))),
            mail_root: cfg.mail_root.clone(),
            dkim_master_key: cfg.dkim_master_key.clone(),
        })
    }

    pub fn from_sqlite_conn(conn: Connection, mail_root: PathBuf, dkim_master_key: Option<String>) -> Self {
        Self {
            backend: DbBackend::Sqlite(Arc::new(Mutex::new(conn))),
            mail_root,
            dkim_master_key,
        }
    }

    pub fn is_healthy(&self) -> bool {
        match &self.backend {
            DbBackend::Mysql(pool) => pool
                .get_conn()
                .and_then(|mut c| c.query_drop("SELECT 1"))
                .is_ok(),
            DbBackend::Sqlite(conn) => conn
                .lock()
                .map(|c| c.query_row("SELECT 1", [], |_| Ok(())).is_ok())
                .unwrap_or(false),
        }
    }

    /// Atomically claims the next due `pending` external job from `mail_queue`.
    pub fn claim_next_pending_job(&self, worker_id: &str) -> Result<Option<OutboundQueueJob>, String> {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().map_err(|e| e.to_string())?;
                // Reclaim expired leases outside the claim transaction to avoid gap-lock deadlocks.
                let _ = conn.query_drop(
                    "UPDATE mail_queue SET status = 'pending', locked_at = NULL, lock_expires_at = NULL
                     WHERE status = 'delivering' AND lock_expires_at IS NOT NULL AND lock_expires_at < CURRENT_TIMESTAMP",
                );
                let mut tx = conn.start_transaction(mysql::TxOpts::default()).map_err(|e| e.to_string())?;
                let row: Option<(String, String, String, String, u32, u32, String, String, String, String)> = tx
                    .query_first(
                        "SELECT q.id, q.message_id, q.recipient, q.trace_id, q.attempts, q.max_attempts,
                                m.mailbox_id, m.from_addr, m.subject, m.blob_path
                         FROM mail_queue q
                         JOIN messages m ON m.id = q.message_id
                         WHERE q.status = 'pending' AND q.next_attempt_at <= CURRENT_TIMESTAMP
                         ORDER BY q.created_at ASC
                         LIMIT 1
                         FOR UPDATE SKIP LOCKED",
                    )
                    .map_err(|e| e.to_string())?;
                let Some(r) = row else {
                    tx.commit().map_err(|e| e.to_string())?;
                    return Ok(None);
                };
                tx.exec_drop(
                    "UPDATE mail_queue
                     SET status = 'delivering', worker_id = ?, locked_at = CURRENT_TIMESTAMP,
                         lock_expires_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 120 SECOND),
                         lease_epoch = lease_epoch + 1, updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?",
                    (worker_id, &r.0),
                )
                .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(Some(OutboundQueueJob {
                    id: r.0,
                    message_id: r.1,
                    recipient: r.2,
                    trace_id: r.3,
                    attempts: r.4,
                    max_attempts: r.5,
                    sender_mailbox_id: r.6,
                    from_addr: r.7,
                    subject: r.8,
                    blob_path: r.9,
                }))
            }
            DbBackend::Sqlite(lock) => {
                let mut conn = lock.lock().map_err(|_| "DB lock poisoned".to_string())?;
                let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                let _ = tx.execute(
                    "UPDATE mail_queue SET status = 'pending', locked_at = NULL, lock_expires_at = NULL
                     WHERE status = 'delivering' AND lock_expires_at IS NOT NULL AND lock_expires_at < CURRENT_TIMESTAMP",
                    [],
                );
                let job_opt = {
                    let mut stmt = tx
                        .prepare(
                            "SELECT q.id, q.message_id, q.recipient, q.trace_id, q.attempts, q.max_attempts,
                                    m.mailbox_id, m.from_addr, m.subject, m.blob_path
                             FROM mail_queue q
                             JOIN messages m ON m.id = q.message_id
                             WHERE q.status = 'pending' AND q.next_attempt_at <= CURRENT_TIMESTAMP
                             ORDER BY q.created_at ASC
                             LIMIT 1",
                        )
                        .map_err(|e| e.to_string())?;
                    let mut rows = stmt
                        .query_map([], |r| {
                            Ok(OutboundQueueJob {
                                id: r.get(0)?,
                                message_id: r.get(1)?,
                                recipient: r.get(2)?,
                                trace_id: r.get(3)?,
                                attempts: r.get(4)?,
                                max_attempts: r.get(5)?,
                                sender_mailbox_id: r.get(6)?,
                                from_addr: r.get(7)?,
                                subject: r.get(8)?,
                                blob_path: r.get(9)?,
                            })
                        })
                        .map_err(|e| e.to_string())?;
                    rows.next().transpose().map_err(|e| e.to_string())?
                };
                if let Some(ref job) = job_opt {
                    tx.execute(
                        "UPDATE mail_queue
                         SET status = 'delivering', worker_id = ?1, locked_at = CURRENT_TIMESTAMP,
                             lock_expires_at = datetime('now', '+120 seconds'),
                             lease_epoch = lease_epoch + 1, updated_at = CURRENT_TIMESTAMP
                         WHERE id = ?2",
                        params![worker_id, &job.id],
                    )
                    .map_err(|e| e.to_string())?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(job_opt)
            }
        }
    }

    pub fn mark_queue_delivered(&self, queue_id: &str) -> Result<(), String> {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().map_err(|e| e.to_string())?;
                conn.exec_drop(
                    "UPDATE mail_queue
                     SET status = 'delivered', attempts = attempts + 1, last_error = NULL,
                         locked_at = NULL, lock_expires_at = NULL, delivery_engine = 'rust',
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?",
                    (queue_id,),
                )
                .map_err(|e| e.to_string())
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().map_err(|_| "DB lock poisoned".to_string())?;
                conn.execute(
                    "UPDATE mail_queue
                     SET status = 'delivered', attempts = attempts + 1, last_error = NULL,
                         locked_at = NULL, lock_expires_at = NULL, delivery_engine = 'rust',
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?1",
                    params![queue_id],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            }
        }
    }

    pub fn mark_queue_retry(
        &self,
        queue_id: &str,
        next_attempts: u32,
        backoff_secs: u64,
        last_error: &str,
    ) -> Result<(), String> {
        let err_trunc: String = last_error.chars().take(500).collect();
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().map_err(|e| e.to_string())?;
                conn.exec_drop(
                    "UPDATE mail_queue
                     SET status = 'pending', attempts = ?,
                         next_attempt_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? SECOND),
                         last_error = ?, locked_at = NULL, lock_expires_at = NULL,
                         delivery_engine = 'rust', updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?",
                    (next_attempts, backoff_secs, err_trunc, queue_id),
                )
                .map_err(|e| e.to_string())
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().map_err(|_| "DB lock poisoned".to_string())?;
                let offset = format!("+{backoff_secs} seconds");
                conn.execute(
                    "UPDATE mail_queue
                     SET status = 'pending', attempts = ?1,
                         next_attempt_at = datetime('now', ?2),
                         last_error = ?3, locked_at = NULL, lock_expires_at = NULL,
                         delivery_engine = 'rust', updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?4",
                    params![next_attempts, offset, err_trunc, queue_id],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            }
        }
    }

    pub fn mark_queue_dlq(&self, queue_id: &str, next_attempts: u32, last_error: &str) -> Result<(), String> {
        let err_trunc: String = last_error.chars().take(500).collect();
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().map_err(|e| e.to_string())?;
                conn.exec_drop(
                    "UPDATE mail_queue
                     SET status = 'dlq', attempts = ?, last_error = ?,
                         locked_at = NULL, lock_expires_at = NULL, delivery_engine = 'rust',
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?",
                    (next_attempts, err_trunc, queue_id),
                )
                .map_err(|e| e.to_string())
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().map_err(|_| "DB lock poisoned".to_string())?;
                conn.execute(
                    "UPDATE mail_queue
                     SET status = 'dlq', attempts = ?1, last_error = ?2,
                         locked_at = NULL, lock_expires_at = NULL, delivery_engine = 'rust',
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?3",
                    params![next_attempts, err_trunc, queue_id],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            }
        }
    }

    pub fn get_active_dkim_key(&self, domain: &str) -> Option<ActiveDkimKey> {
        let master = self.dkim_master_key.as_ref()?;
        let row: Option<(String, String, String, String)> = match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().ok()?;
                conn.exec_first(
                    "SELECT k.domain_id, k.selector, k.algorithm, k.private_key_path
                     FROM dkim_keys k
                     JOIN domains d ON d.id = k.domain_id
                     WHERE LOWER(d.domain) = LOWER(?) AND k.is_active = 1
                     ORDER BY k.created_at DESC LIMIT 1",
                    (domain,),
                )
                .ok()?
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().ok()?;
                conn.query_row(
                    "SELECT k.domain_id, k.selector, k.algorithm, k.private_key_path
                     FROM dkim_keys k
                     JOIN domains d ON d.id = k.domain_id
                     WHERE LOWER(d.domain) = LOWER(?1) AND k.is_active = 1
                     ORDER BY k.created_at DESC LIMIT 1",
                    params![domain],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .ok()
            }
        };
        let (domain_id, selector, algorithm, encrypted) = row?;
        let pem = decrypt_dkim_private_key(master, &encrypted, &domain_id, &selector, &algorithm)?;
        Some(ActiveDkimKey {
            domain_id,
            selector,
            algorithm,
            private_key_pem: pem,
        })
    }

    pub fn is_local_domain(&self, domain: &str) -> bool {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let Ok(mut conn) = pool.get_conn() else { return false; };
                let row: Option<String> = conn
                    .exec_first(
                        "SELECT id FROM domains WHERE LOWER(domain) = LOWER(?) AND status != 'suspended' LIMIT 1",
                        (domain,),
                    )
                    .ok()
                    .flatten();
                row.is_some()
            }
            DbBackend::Sqlite(lock) => {
                let Ok(conn) = lock.lock() else { return false; };
                conn.query_row(
                    "SELECT id FROM domains WHERE LOWER(domain) = LOWER(?1) AND status != 'suspended' LIMIT 1",
                    params![domain],
                    |r| r.get::<_, String>(0),
                )
                .is_ok()
            }
        }
    }

    pub fn resolve_local_recipient(&self, email: &str) -> Option<(String, String)> {
        let normalized = email.trim().to_lowercase();
        let direct = self.find_active_mailbox_by_email(&normalized);
        if direct.is_some() {
            return direct;
        }
        // Check mailbox_aliases
        let alias_target: Option<String> = match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().ok()?;
                conn.exec_first(
                    "SELECT m.email FROM mailbox_aliases a
                     JOIN mailboxes m ON m.id = a.mailbox_id
                     WHERE LOWER(a.alias_email) = ? AND m.status = 'active' LIMIT 1",
                    (&normalized,),
                )
                .ok()
                .flatten()
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().ok()?;
                conn.query_row(
                    "SELECT m.email FROM mailbox_aliases a
                     JOIN mailboxes m ON m.id = a.mailbox_id
                     WHERE LOWER(a.alias_email) = ?1 AND m.status = 'active' LIMIT 1",
                    params![&normalized],
                    |r| r.get::<_, String>(0),
                )
                .ok()
            }
        };
        alias_target.and_then(|t| self.find_active_mailbox_by_email(&t))
    }

    fn find_active_mailbox_by_email(&self, email: &str) -> Option<(String, String)> {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().ok()?;
                conn.exec_first(
                    "SELECT id, domain_id FROM mailboxes WHERE LOWER(email) = LOWER(?) AND status = 'active' LIMIT 1",
                    (email,),
                )
                .ok()
                .flatten()
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().ok()?;
                conn.query_row(
                    "SELECT id, domain_id FROM mailboxes WHERE LOWER(email) = LOWER(?1) AND status = 'active' LIMIT 1",
                    params![email],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok()
            }
        }
    }

    pub fn verify_mailbox_credentials(&self, email: &str, password: &str) -> Option<AuthMailbox> {
        let normalized = email.trim().to_lowercase();
        let row: Option<(String, String, String, String)> = match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().ok()?;
                conn.exec_first(
                    "SELECT id, domain_id, email, password_hash FROM mailboxes
                     WHERE LOWER(email) = ? AND status = 'active' LIMIT 1",
                    (&normalized,),
                )
                .ok()
                .flatten()
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().ok()?;
                conn.query_row(
                    "SELECT id, domain_id, email, password_hash FROM mailboxes
                     WHERE LOWER(email) = ?1 AND status = 'active' LIMIT 1",
                    params![&normalized],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .ok()
            }
        };
        let (id, domain_id, mb_email, hash_str) = row?;
        let parsed = PasswordHash::new(&hash_str).ok()?;
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .ok()?;
        Some(AuthMailbox {
            id,
            domain_id,
            email: mb_email,
        })
    }

    /// Delivers a message into a local mailbox's INBOX (or target folder), checking quota,
    /// incrementing `uid_next`, writing `.eml`, and inserting DB + audit + notification rows.
    pub fn deliver_local_message(
        &self,
        mailbox_id: &str,
        domain_id: &str,
        folder_name: &str,
        from_addr: &str,
        subject: &str,
        trace_id: &str,
        raw_eml: &[u8],
        delivery_engine: &str,
    ) -> Result<String, String> {
        let msg_id = Uuid::new_v4().to_string();
        let size_bytes = raw_eml.len() as u64;
        let blob_path = self.mail_root.join(mailbox_id).join(format!("{msg_id}.eml"));
        let blob_str = blob_path.to_string_lossy().to_string();
        let snippet = extract_snippet(raw_eml);
        let rfc_msg_id = extract_header_value(raw_eml, "message-id")
            .unwrap_or_else(|| format!("<{msg_id}@pingmail.local>"));

        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().map_err(|e| e.to_string())?;
                let mut tx = conn.start_transaction(mysql::TxOpts::default()).map_err(|e| e.to_string())?;
                let quota_mb: Option<u64> = tx
                    .exec_first(
                        "SELECT quota_mb FROM mailboxes WHERE id = ? AND status = 'active' LIMIT 1 FOR UPDATE",
                        (mailbox_id,),
                    )
                    .map_err(|e| e.to_string())?;
                let quota_mb = quota_mb.ok_or_else(|| "MAILBOX_NOT_FOUND".to_string())?;
                let used: u64 = tx
                    .exec_first(
                        "SELECT COALESCE(used_bytes, 0) FROM mailbox_usage WHERE mailbox_id = ? FOR UPDATE",
                        (mailbox_id,),
                    )
                    .map_err(|e| e.to_string())?
                    .unwrap_or(0);
                if used + size_bytes > quota_mb * 1024 * 1024 {
                    return Err("QUOTA_EXCEEDED".to_string());
                }

                let folder: Option<(String, u32)> = tx
                    .exec_first(
                        "SELECT id, uid_next FROM mail_folders WHERE mailbox_id = ? AND name = ? LIMIT 1 FOR UPDATE",
                        (mailbox_id, folder_name),
                    )
                    .map_err(|e| e.to_string())?;
                let (folder_id, uid) = folder.ok_or_else(|| "FOLDER_NOT_FOUND".to_string())?;

                if let Some(parent) = blob_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                fs::write(&blob_path, raw_eml).map_err(|e| e.to_string())?;

                tx.exec_drop(
                    "UPDATE mail_folders SET uid_next = uid_next + 1, sync_cursor = sync_cursor + 1 WHERE id = ?",
                    (&folder_id,),
                )
                .map_err(|e| e.to_string())?;

                tx.exec_drop(
                    "INSERT INTO messages
                     (id, mailbox_id, folder_id, imap_uid, message_id_header, trace_id, delivery_engine, from_addr, subject, snippet, blob_path, size_bytes, is_read)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)",
                    (
                        &msg_id,
                        mailbox_id,
                        &folder_id,
                        uid,
                        &rfc_msg_id,
                        trace_id,
                        delivery_engine,
                        from_addr,
                        subject,
                        &snippet,
                        &blob_str,
                        size_bytes,
                    ),
                )
                .map_err(|e| e.to_string())?;

                tx.exec_drop(
                    "INSERT INTO mailbox_usage (mailbox_id, used_bytes, message_count) VALUES (?, ?, 1)
                     ON DUPLICATE KEY UPDATE used_bytes = used_bytes + VALUES(used_bytes), message_count = message_count + 1",
                    (mailbox_id, size_bytes),
                )
                .map_err(|e| e.to_string())?;

                let _ = tx.exec_drop(
                    "INSERT INTO workspace_notifications (id, mailbox_id, domain_id, app_key, event_type, title, body, link_url)
                     VALUES (?, ?, ?, 'mail', 'new_mail', ?, ?, '/webmail')",
                    (
                        Uuid::new_v4().to_string(),
                        mailbox_id,
                        domain_id,
                        format!("New email from {from_addr}"),
                        subject,
                    ),
                );
                let _ = tx.exec_drop(
                    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata)
                     VALUES (?, ?, 'mail.deliver.local', 'messages', ?, ?)",
                    (
                        Uuid::new_v4().to_string(),
                        mailbox_id,
                        &msg_id,
                        serde_json::json!({ "trace_id": trace_id, "delivery_engine": delivery_engine }).to_string(),
                    ),
                );
                tx.commit().map_err(|e| e.to_string())?;
                Ok(msg_id)
            }
            DbBackend::Sqlite(lock) => {
                let mut conn = lock.lock().map_err(|_| "DB lock poisoned".to_string())?;
                let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
                let quota_mb: u64 = tx
                    .query_row(
                        "SELECT quota_mb FROM mailboxes WHERE id = ?1 AND status = 'active' LIMIT 1",
                        params![mailbox_id],
                        |r| r.get(0),
                    )
                    .map_err(|_| "MAILBOX_NOT_FOUND".to_string())?;
                let used: u64 = tx
                    .query_row(
                        "SELECT COALESCE(used_bytes, 0) FROM mailbox_usage WHERE mailbox_id = ?1",
                        params![mailbox_id],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if used + size_bytes > quota_mb * 1024 * 1024 {
                    return Err("QUOTA_EXCEEDED".to_string());
                }

                let (folder_id, uid): (String, u32) = tx
                    .query_row(
                        "SELECT id, uid_next FROM mail_folders WHERE mailbox_id = ?1 AND name = ?2 LIMIT 1",
                        params![mailbox_id, folder_name],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .map_err(|_| "FOLDER_NOT_FOUND".to_string())?;

                if let Some(parent) = blob_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                fs::write(&blob_path, raw_eml).map_err(|e| e.to_string())?;

                tx.execute(
                    "UPDATE mail_folders SET uid_next = uid_next + 1, sync_cursor = sync_cursor + 1 WHERE id = ?1",
                    params![&folder_id],
                )
                .map_err(|e| e.to_string())?;

                tx.execute(
                    "INSERT INTO messages
                     (id, mailbox_id, folder_id, imap_uid, message_id_header, trace_id, delivery_engine, from_addr, subject, snippet, blob_path, size_bytes, is_read)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0)",
                    params![
                        &msg_id,
                        mailbox_id,
                        &folder_id,
                        uid,
                        &rfc_msg_id,
                        trace_id,
                        delivery_engine,
                        from_addr,
                        subject,
                        &snippet,
                        &blob_str,
                        size_bytes as i64,
                    ],
                )
                .map_err(|e| e.to_string())?;

                tx.execute(
                    "INSERT INTO mailbox_usage (mailbox_id, used_bytes, message_count) VALUES (?1, ?2, 1)
                     ON CONFLICT(mailbox_id) DO UPDATE SET used_bytes = used_bytes + excluded.used_bytes, message_count = message_count + 1",
                    params![mailbox_id, size_bytes as i64],
                )
                .map_err(|e| e.to_string())?;

                let _ = tx.execute(
                    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata)
                     VALUES (?1, ?2, 'mail.deliver.local', 'messages', ?3, ?4)",
                    params![
                        Uuid::new_v4().to_string(),
                        mailbox_id,
                        &msg_id,
                        serde_json::json!({ "trace_id": trace_id, "delivery_engine": delivery_engine }).to_string(),
                    ],
                );
                tx.commit().map_err(|e| e.to_string())?;
                Ok(msg_id)
            }
        }
    }

    pub fn enqueue_external_message(
        &self,
        sender_mailbox_id: &str,
        sender_domain_id: &str,
        from_email: &str,
        recipient: &str,
        subject: &str,
        trace_id: &str,
        raw_eml: &[u8],
        delivery_engine: &str,
    ) -> Result<String, String> {
        let sent_msg_id = self.deliver_local_message(
            sender_mailbox_id,
            sender_domain_id,
            "Sent",
            from_email,
            subject,
            trace_id,
            raw_eml,
            delivery_engine,
        )?;
        let queue_id = Uuid::new_v4().to_string();
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let mut conn = pool.get_conn().map_err(|e| e.to_string())?;
                conn.exec_drop(
                    "INSERT INTO mail_queue (id, message_id, recipient, trace_id, delivery_engine, status)
                     VALUES (?, ?, ?, ?, ?, 'pending')",
                    (&queue_id, &sent_msg_id, recipient, trace_id, delivery_engine),
                )
                .map_err(|e| e.to_string())?;
            }
            DbBackend::Sqlite(lock) => {
                let conn = lock.lock().map_err(|_| "DB lock poisoned".to_string())?;
                conn.execute(
                    "INSERT INTO mail_queue (id, message_id, recipient, trace_id, delivery_engine, status)
                     VALUES (?1, ?2, ?3, ?4, ?5, 'pending')",
                    params![&queue_id, &sent_msg_id, recipient, trace_id, delivery_engine],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        Ok(queue_id)
    }

    pub fn list_folders(&self, mailbox_id: &str) -> Vec<FolderRecord> {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let Ok(mut conn) = pool.get_conn() else { return vec![]; };
                conn.exec_map(
                    "SELECT id, name, uid_validity, uid_next FROM mail_folders WHERE mailbox_id = ? ORDER BY name ASC",
                    (mailbox_id,),
                    |(id, name, uid_validity, uid_next)| FolderRecord { id, name, uid_validity, uid_next },
                )
                .unwrap_or_default()
            }
            DbBackend::Sqlite(lock) => {
                let Ok(conn) = lock.lock() else { return vec![]; };
                let Ok(mut stmt) = conn.prepare(
                    "SELECT id, name, uid_validity, uid_next FROM mail_folders WHERE mailbox_id = ?1 ORDER BY name ASC",
                ) else { return vec![]; };
                let Ok(rows) = stmt.query_map(params![mailbox_id], |r| {
                    Ok(FolderRecord {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        uid_validity: r.get(2)?,
                        uid_next: r.get(3)?,
                    })
                }) else { return vec![]; };
                rows.filter_map(|r| r.ok()).collect()
            }
        }
    }

    pub fn list_folder_messages(&self, mailbox_id: &str, folder_name: &str) -> Vec<MessageRecord> {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let Ok(mut conn) = pool.get_conn() else { return vec![]; };
                conn.exec_map(
                    "SELECT m.id, m.imap_uid, m.from_addr, m.subject, m.blob_path, m.size_bytes, m.is_read, CAST(m.received_at AS CHAR)
                     FROM messages m
                     JOIN mail_folders f ON f.id = m.folder_id
                     WHERE m.mailbox_id = ? AND LOWER(f.name) = LOWER(?)
                     ORDER BY m.imap_uid ASC",
                    (mailbox_id, folder_name),
                    |(id, imap_uid, from_addr, subject, blob_path, size_bytes, is_read, received_at)| MessageRecord {
                        id,
                        imap_uid,
                        from_addr,
                        subject,
                        blob_path,
                        size_bytes,
                        is_read,
                        received_at,
                    },
                )
                .unwrap_or_default()
            }
            DbBackend::Sqlite(lock) => {
                let Ok(conn) = lock.lock() else { return vec![]; };
                let Ok(mut stmt) = conn.prepare(
                    "SELECT m.id, m.imap_uid, m.from_addr, m.subject, m.blob_path, m.size_bytes, m.is_read, m.received_at
                     FROM messages m
                     JOIN mail_folders f ON f.id = m.folder_id
                     WHERE m.mailbox_id = ?1 AND LOWER(f.name) = LOWER(?2)
                     ORDER BY m.imap_uid ASC",
                ) else { return vec![]; };
                let Ok(rows) = stmt.query_map(params![mailbox_id, folder_name], |r| {
                    let read_int: i64 = r.get(6)?;
                    let size_int: i64 = r.get(5)?;
                    Ok(MessageRecord {
                        id: r.get(0)?,
                        imap_uid: r.get(1)?,
                        from_addr: r.get(2)?,
                        subject: r.get(3)?,
                        blob_path: r.get(4)?,
                        size_bytes: size_int.max(0) as u64,
                        is_read: read_int != 0,
                        received_at: r.get(7)?,
                    })
                }) else { return vec![]; };
                rows.filter_map(|r| r.ok()).collect()
            }
        }
    }

    pub fn set_message_seen(&self, mailbox_id: &str, message_id: &str, seen: bool) -> bool {
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let Ok(mut conn) = pool.get_conn() else { return false; };
                conn.exec_drop(
                    "UPDATE messages SET is_read = ? WHERE id = ? AND mailbox_id = ?",
                    (seen, message_id, mailbox_id),
                )
                .is_ok()
            }
            DbBackend::Sqlite(lock) => {
                let Ok(conn) = lock.lock() else { return false; };
                conn.execute(
                    "UPDATE messages SET is_read = ?1 WHERE id = ?2 AND mailbox_id = ?3",
                    params![if seen { 1 } else { 0 }, message_id, mailbox_id],
                )
                .is_ok()
            }
        }
    }

    pub fn delete_message(&self, mailbox_id: &str, message_id: &str, blob_path: &str, size_bytes: u64) -> bool {
        let _ = fs::remove_file(blob_path);
        match &self.backend {
            DbBackend::Mysql(pool) => {
                let Ok(mut conn) = pool.get_conn() else { return false; };
                if conn
                    .exec_drop("DELETE FROM messages WHERE id = ? AND mailbox_id = ?", (message_id, mailbox_id))
                    .is_ok()
                {
                    let _ = conn.exec_drop(
                        "UPDATE mailbox_usage SET used_bytes = GREATEST(0, CAST(used_bytes AS SIGNED) - ?), message_count = GREATEST(0, CAST(message_count AS SIGNED) - 1) WHERE mailbox_id = ?",
                        (size_bytes as i64, mailbox_id),
                    );
                    return true;
                }
                false
            }
            DbBackend::Sqlite(lock) => {
                let Ok(conn) = lock.lock() else { return false; };
                if conn
                    .execute("DELETE FROM messages WHERE id = ?1 AND mailbox_id = ?2", params![message_id, mailbox_id])
                    .is_ok()
                {
                    let _ = conn.execute(
                        "UPDATE mailbox_usage SET used_bytes = MAX(0, used_bytes - ?1), message_count = MAX(0, message_count - 1) WHERE mailbox_id = ?2",
                        params![size_bytes as i64, mailbox_id],
                    );
                    return true;
                }
                false
            }
        }
    }
}

fn decrypt_dkim_private_key(
    master_key_raw: &str,
    payload: &str,
    domain_id: &str,
    selector: &str,
    algorithm: &str,
) -> Option<String> {
    let parts: Vec<&str> = payload.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let iv = B64.decode(parts[0]).ok()?;
    let tag = B64.decode(parts[1]).ok()?;
    let data = B64.decode(parts[2]).ok()?;
    if iv.len() != 12 {
        return None;
    }
    let key_hash = Sha256::digest(master_key_raw.as_bytes());
    let cipher = Aes256Gcm::new_from_slice(&key_hash).ok()?;
    let mut combined = Vec::with_capacity(data.len() + tag.len());
    combined.extend_from_slice(&data);
    combined.extend_from_slice(&tag);
    let aad = format!("{domain_id}:{selector}:{algorithm}");
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(&iv),
            Payload {
                msg: &combined,
                aad: aad.as_bytes(),
            },
        )
        .ok()?;
    String::from_utf8(plaintext).ok()
}

pub fn extract_header_value(raw_eml: &[u8], header_name: &str) -> Option<String> {
    let text = String::from_utf8_lossy(raw_eml);
    let header_block = text.split("\r\n\r\n").next().unwrap_or(&text);
    for line in header_block.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case(header_name) {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

fn extract_snippet(raw_eml: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw_eml);
    let body = text
        .split_once("\r\n\r\n")
        .map(|(_, b)| b)
        .or_else(|| text.split_once("\n\n").map(|(_, b)| b))
        .unwrap_or("");
    body.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect()
}
