-- PingDart Mail — Forward-Only Migration 0007: Webmail Sync, Attachments, Drafts, Contacts & Preferences

ALTER TABLE mail_folders
  ADD COLUMN sync_cursor BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER uid_next;

ALTER TABLE messages
  ADD COLUMN original_folder_id CHAR(36) NULL AFTER folder_id,
  ADD COLUMN in_reply_to VARCHAR(512) NULL AFTER message_id_header,
  ADD COLUMN thread_id CHAR(36) NULL AFTER in_reply_to;

CREATE TABLE IF NOT EXISTS message_attachments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  message_id CHAR(36) NOT NULL,
  mailbox_id CHAR(36) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  content_type VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INT UNSIGNED NOT NULL DEFAULT 0,
  storage_path VARCHAR(512) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_attach_msg (message_id),
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mail_drafts (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  to_addrs TEXT NOT NULL,
  cc_addrs TEXT NOT NULL,
  bcc_addrs TEXT NOT NULL,
  subject VARCHAR(998) NOT NULL DEFAULT '',
  html_body MEDIUMTEXT NOT NULL,
  text_body MEDIUMTEXT NOT NULL,
  in_reply_to VARCHAR(512) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_drafts_mailbox (mailbox_id, updated_at DESC),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contacts (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  group_name VARCHAR(128) NOT NULL DEFAULT '',
  notes TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mailbox_contact (mailbox_id, email),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mailbox_preferences (
  mailbox_id CHAR(36) NOT NULL PRIMARY KEY,
  signature_html TEXT NOT NULL,
  default_reply_mode ENUM('reply', 'reply_all') NOT NULL DEFAULT 'reply',
  block_remote_images BOOLEAN NOT NULL DEFAULT TRUE,
  theme ENUM('system', 'light', 'dark') NOT NULL DEFAULT 'system',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
