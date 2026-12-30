-- PingDart Mail — Forward-Only Migration 0004: Mailbox Aliases, Forwarding & Autoresponders

CREATE TABLE IF NOT EXISTS mailbox_aliases (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  source_email VARCHAR(255) NOT NULL UNIQUE,
  target_mailbox_id CHAR(36) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE,
  FOREIGN KEY (target_mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mailbox_forwarding (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  forward_to VARCHAR(255) NOT NULL,
  keep_copy BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mailbox_forward (mailbox_id, forward_to),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mailbox_autoresponders (
  mailbox_id CHAR(36) NOT NULL PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  subject VARCHAR(255) NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  starts_at TIMESTAMP NULL,
  ends_at TIMESTAMP NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS autoresponder_replies (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  recipient_email VARCHAR(255) NOT NULL,
  replied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  suppress_until TIMESTAMP NOT NULL,
  UNIQUE KEY uq_autoresponder_recipient (mailbox_id, recipient_email),
  INDEX idx_autoresponder_suppress (mailbox_id, suppress_until),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
