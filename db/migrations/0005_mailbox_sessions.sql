-- PingDart Mail — Forward-Only Migration 0005: Mailbox Sessions & Credential Versioning

ALTER TABLE mailboxes
  ADD COLUMN credential_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER password_hash;

CREATE TABLE IF NOT EXISTS mailbox_sessions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  credential_version INT UNSIGNED NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  revoked_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_mb_sessions_mailbox (mailbox_id),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
