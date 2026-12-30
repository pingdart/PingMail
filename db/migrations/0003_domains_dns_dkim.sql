-- PingDart Mail — Forward-Only Migration 0003: Domain Verification, Limits & DNS Records

ALTER TABLE domains
  ADD COLUMN verification_token VARCHAR(128) NULL AFTER receiving_enabled,
  ADD COLUMN verified_at TIMESTAMP NULL AFTER verification_token,
  ADD COLUMN daily_send_limit INT UNSIGNED NOT NULL DEFAULT 1000 AFTER verified_at,
  ADD COLUMN dkim_enabled BOOLEAN NOT NULL DEFAULT TRUE AFTER daily_send_limit;

ALTER TABLE dkim_keys
  ADD COLUMN encrypted_private_key TEXT NULL AFTER private_key_path;

CREATE TABLE IF NOT EXISTS domain_dns_records (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  record_type ENUM('A', 'AAAA', 'MX', 'SPF', 'DKIM', 'DMARC', 'PTR', 'CAA', 'SRV', 'TXT') NOT NULL,
  host VARCHAR(255) NOT NULL,
  expected_value TEXT NOT NULL,
  priority INT UNSIGNED NULL,
  status ENUM('pending', 'pass', 'fail') NOT NULL DEFAULT 'pending',
  last_error TEXT NULL,
  checked_at TIMESTAMP NULL,
  UNIQUE KEY uq_domain_record (domain_id, record_type, host),
  FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS domain_verifications (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  method ENUM('dns_txt') NOT NULL DEFAULT 'dns_txt',
  token VARCHAR(128) NOT NULL,
  status ENUM('pending', 'verified', 'failed') NOT NULL DEFAULT 'pending',
  verified_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
