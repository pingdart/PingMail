-- PingMail Workspace — Forward-Only Migration 0011: Phone & Company fields in workspace_contact_profiles

ALTER TABLE workspace_contact_profiles ADD COLUMN phone VARCHAR(64) NULL;
ALTER TABLE workspace_contact_profiles ADD COLUMN company VARCHAR(191) NULL;
