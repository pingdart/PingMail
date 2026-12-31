-- PingMail Workspace — Forward-Only Migration 0014: Per-User Drive Storage Quotas

ALTER TABLE mailboxes
  ADD COLUMN drive_quota_bytes BIGINT UNSIGNED NOT NULL DEFAULT 1073741824 AFTER quota_mb;
