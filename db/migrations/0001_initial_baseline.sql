-- PingDart Mail — Forward-Only Initial Schema Baseline (0001)
-- Safety rule: Never run destructive DROP TABLE statements against existing databases.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) NOT NULL PRIMARY KEY,
  checksum VARCHAR(64) NOT NULL,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) NOT NULL PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  display_name VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS roles (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(64) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id CHAR(36) NOT NULL,
  role_id CHAR(36) NOT NULL,
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS domains (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain VARCHAR(255) NOT NULL UNIQUE,
  status ENUM('pending_dns', 'ready', 'suspended') NOT NULL DEFAULT 'pending_dns',
  dns_status ENUM('not_verified', 'incomplete', 'verified') NOT NULL DEFAULT 'not_verified',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  receiving_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dkim_keys (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  selector VARCHAR(64) NOT NULL DEFAULT 'default',
  key_id VARCHAR(64) NOT NULL,
  algorithm ENUM('rsa2048', 'ed25519') NOT NULL DEFAULT 'rsa2048',
  public_key TEXT NOT NULL,
  private_key_path VARCHAR(512) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_domain_selector_kid (domain_id, selector, key_id),
  FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mailboxes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  display_name VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  quota_mb INT UNSIGNED NOT NULL DEFAULT 5120,
  status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mailbox_usage (
  mailbox_id CHAR(36) NOT NULL PRIMARY KEY,
  used_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  message_count INT UNSIGNED NOT NULL DEFAULT 0,
  last_login_at TIMESTAMP NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mail_folders (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  uid_validity INT UNSIGNED NOT NULL,
  uid_next INT UNSIGNED NOT NULL DEFAULT 1,
  UNIQUE KEY uq_mailbox_folder (mailbox_id, name),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messages (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  folder_id CHAR(36) NOT NULL,
  imap_uid INT UNSIGNED NOT NULL,
  message_id_header VARCHAR(512) NOT NULL,
  trace_id VARCHAR(64) NOT NULL,
  from_addr VARCHAR(320) NOT NULL,
  subject VARCHAR(998) NOT NULL DEFAULT '',
  snippet VARCHAR(512) NOT NULL DEFAULT '',
  blob_path VARCHAR(512) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL DEFAULT 0,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  is_starred BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_folder_uid (folder_id, imap_uid),
  INDEX idx_mailbox_received (mailbox_id, received_at DESC),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE,
  FOREIGN KEY (folder_id) REFERENCES mail_folders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mail_queue (
  id CHAR(36) NOT NULL PRIMARY KEY,
  message_id CHAR(36) NOT NULL,
  recipient VARCHAR(320) NOT NULL,
  trace_id VARCHAR(64) NOT NULL,
  status ENUM('pending', 'delivering', 'delivered', 'failed', 'dlq') NOT NULL DEFAULT 'pending',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts INT UNSIGNED NOT NULL DEFAULT 8,
  lease_epoch BIGINT UNSIGNED NOT NULL DEFAULT 0,
  worker_id VARCHAR(128) NULL,
  locked_at TIMESTAMP NULL,
  lock_expires_at TIMESTAMP NULL,
  next_attempt_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mail_queue_msg_recipient (message_id, recipient),
  INDEX idx_queue_due (status, next_attempt_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS licenses (
  id CHAR(36) NOT NULL PRIMARY KEY,
  license_key VARCHAR(64) NOT NULL UNIQUE,
  edition ENUM('free', 'basic', 'pro') NOT NULL DEFAULT 'free',
  status ENUM('active', 'expired', 'revoked') NOT NULL DEFAULT 'active',
  max_domains INT UNSIGNED NOT NULL DEFAULT 1,
  max_mailboxes INT UNSIGNED NOT NULL DEFAULT 10,
  signed_token TEXT NULL,
  expires_at TIMESTAMP NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_updates (
  id CHAR(36) NOT NULL PRIMARY KEY,
  target_version VARCHAR(64) NOT NULL,
  image_digest VARCHAR(128) NOT NULL,
  state ENUM('checking', 'downloading', 'backed_up', 'migrating', 'switching', 'verifying', 'completed', 'failed') NOT NULL,
  error_message TEXT NULL,
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  actor_id CHAR(36) NULL,
  action VARCHAR(128) NOT NULL,
  target_type VARCHAR(64) NULL,
  target_id VARCHAR(128) NULL,
  metadata JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
