ALTER TABLE mailbox_sessions
  ADD COLUMN user_agent VARCHAR(512) NULL,
  ADD COLUMN ip_address VARCHAR(128) NULL,
  ADD COLUMN last_active_at DATETIME NULL;
