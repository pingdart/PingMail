-- PingMail Workspace — Forward-Only Migration 0010: PingMail Drive

CREATE TABLE IF NOT EXISTS workspace_drive_folders (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  owner_mailbox_id CHAR(36) NOT NULL,
  parent_id CHAR(36) NULL,
  name VARCHAR(191) NOT NULL,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_drive_folder_owner (owner_mailbox_id, parent_id),
  KEY idx_drive_folder_domain (domain_id, is_shared)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_drive_files (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  owner_mailbox_id CHAR(36) NOT NULL,
  folder_id CHAR(36) NULL,
  name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(191) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  storage_provider VARCHAR(32) NOT NULL DEFAULT 'local',
  storage_key VARCHAR(512) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  is_starred BOOLEAN NOT NULL DEFAULT FALSE,
  is_trashed BOOLEAN NOT NULL DEFAULT FALSE,
  trashed_at TIMESTAMP NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_drive_file_owner (owner_mailbox_id, is_trashed, folder_id),
  KEY idx_drive_file_domain (domain_id, is_shared)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_drive_versions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  file_id CHAR(36) NOT NULL,
  version INT NOT NULL,
  storage_key VARCHAR(512) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  sha256 CHAR(64) NOT NULL,
  uploaded_by CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_drive_ver_file (file_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_drive_shares (
  id CHAR(36) NOT NULL PRIMARY KEY,
  file_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  share_token VARCHAR(128) NOT NULL,
  password_hash VARCHAR(255) NULL,
  expires_at TIMESTAMP NULL,
  allow_download BOOLEAN NOT NULL DEFAULT TRUE,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_drive_share_token (share_token),
  KEY idx_drive_share_file (file_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
