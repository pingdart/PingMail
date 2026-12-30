-- PingDart Mail — Forward-Only Migration 0008: Licensing Extensions & Backup Jobs

ALTER TABLE licenses
  ADD COLUMN installation_id VARCHAR(128) NULL AFTER license_key,
  ADD COLUMN grace_period_days INT UNSIGNED NOT NULL DEFAULT 14 AFTER expires_at,
  ADD COLUMN last_verified_at TIMESTAMP NULL AFTER grace_period_days;

CREATE TABLE IF NOT EXISTS license_audit_logs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  license_id CHAR(36) NULL,
  action VARCHAR(64) NOT NULL,
  details JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS backup_jobs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  backup_type ENUM('manual', 'scheduled', 'pre_upgrade') NOT NULL DEFAULT 'manual',
  status ENUM('running', 'completed', 'failed', 'verified') NOT NULL DEFAULT 'running',
  archive_path VARCHAR(512) NULL,
  manifest_sha256 CHAR(64) NULL,
  includes_db BOOLEAN NOT NULL DEFAULT TRUE,
  includes_mail BOOLEAN NOT NULL DEFAULT TRUE,
  includes_dkim BOOLEAN NOT NULL DEFAULT TRUE,
  error_message TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
