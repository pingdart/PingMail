-- PingDart Mail — Forward-Only Migration 0006: Durable Quota Reservations

ALTER TABLE mailbox_usage
  ADD COLUMN reserved_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER used_bytes;

CREATE TABLE IF NOT EXISTS mailbox_quota_reservations (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  reserved_bytes BIGINT UNSIGNED NOT NULL,
  status ENUM('reserved', 'committed', 'released') NOT NULL DEFAULT 'reserved',
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_res_mailbox_status (mailbox_id, status),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
