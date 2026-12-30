-- PingMail Workspace — Forward-Only Migration 0012: Universal Import & Migration Jobs

CREATE TABLE IF NOT EXISTS workspace_import_jobs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  source_type VARCHAR(64) NOT NULL DEFAULT 'auto',
  detected_format VARCHAR(64) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  file_size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  options_json JSON NULL,
  preview_json JSON NULL,
  status ENUM('preview', 'queued', 'processing', 'completed', 'failed') NOT NULL DEFAULT 'preview',
  total_messages INT NOT NULL DEFAULT 0,
  imported_count INT NOT NULL DEFAULT 0,
  skipped_count INT NOT NULL DEFAULT 0,
  duplicate_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  attachments_count INT NOT NULL DEFAULT 0,
  error_report_json JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL,
  KEY idx_import_jobs_mailbox (mailbox_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
