-- PingMail Workspace — Forward-Only Migration 0013: Drive Internal User Permissions

CREATE TABLE IF NOT EXISTS workspace_drive_permissions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  target_type ENUM('folder', 'file') NOT NULL,
  target_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  grantee_mailbox_id CHAR(36) NOT NULL,
  grantee_email VARCHAR(255) NOT NULL,
  permission ENUM('view', 'edit') NOT NULL DEFAULT 'view',
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_drive_perm (target_type, target_id, grantee_mailbox_id),
  KEY idx_drive_perm_grantee (grantee_mailbox_id, target_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
