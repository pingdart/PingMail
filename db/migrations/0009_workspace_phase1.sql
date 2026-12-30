-- PingMail Workspace — Forward-Only Migration 0009: Phase 1 Foundation, Notifications, Contacts, Calendar & Tasks

CREATE TABLE IF NOT EXISTS workspace_organizations (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  name VARCHAR(191) NOT NULL,
  status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
  settings_json JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_workspace_org_domain (domain_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_teams (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  description VARCHAR(255) NULL,
  created_by VARCHAR(191) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_workspace_team_name (domain_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_team_members (
  id CHAR(36) NOT NULL PRIMARY KEY,
  team_id CHAR(36) NOT NULL,
  mailbox_id CHAR(36) NOT NULL,
  role ENUM('lead', 'member') NOT NULL DEFAULT 'member',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_workspace_team_member (team_id, mailbox_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_app_policies (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  app_key VARCHAR(32) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  policy_json JSON NULL,
  updated_by VARCHAR(191) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_workspace_app_policy (domain_id, app_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_notifications (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  app_key VARCHAR(32) NOT NULL DEFAULT 'system',
  event_type VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NULL,
  link_url VARCHAR(255) NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMP NULL,
  delivery_status ENUM('pending', 'delivered', 'failed') NOT NULL DEFAULT 'delivered',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_notif_mailbox_read (mailbox_id, is_read, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_notification_preferences (
  mailbox_id CHAR(36) NOT NULL PRIMARY KEY,
  in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  email_digest_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  calendar_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  task_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  mail_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_contact_profiles (
  contact_id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  job_title VARCHAR(128) NULL,
  secondary_email VARCHAR(255) NULL,
  address TEXT NULL,
  birthday DATE NULL,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_contact_prof_domain (domain_id, is_shared)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_contact_groups (
  id CHAR(36) NOT NULL PRIMARY KEY,
  mailbox_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_contact_group_name (mailbox_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_contact_group_members (
  group_id CHAR(36) NOT NULL,
  contact_id CHAR(36) NOT NULL,
  PRIMARY KEY (group_id, contact_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_calendars (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  owner_mailbox_id CHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  color VARCHAR(32) NOT NULL DEFAULT '#0891b2',
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_cal_owner (owner_mailbox_id),
  KEY idx_cal_domain_shared (domain_id, is_shared)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_calendar_events (
  id CHAR(36) NOT NULL PRIMARY KEY,
  calendar_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  organizer_mailbox_id CHAR(36) NOT NULL,
  uid_ics VARCHAR(191) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  location VARCHAR(255) NULL,
  meeting_url VARCHAR(512) NULL,
  start_utc VARCHAR(32) NOT NULL,
  end_utc VARCHAR(32) NOT NULL,
  original_timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  all_day BOOLEAN NOT NULL DEFAULT FALSE,
  rrule VARCHAR(255) NULL,
  status ENUM('confirmed', 'tentative', 'cancelled') NOT NULL DEFAULT 'confirmed',
  reminder_minutes INT NOT NULL DEFAULT 15,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cal_event_uid (domain_id, uid_ics),
  KEY idx_cal_event_range (calendar_id, start_utc, end_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_calendar_attendees (
  id CHAR(36) NOT NULL PRIMARY KEY,
  event_id CHAR(36) NOT NULL,
  mailbox_id CHAR(36) NULL,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(128) NULL,
  rsvp_status ENUM('pending', 'accepted', 'declined', 'tentative') NOT NULL DEFAULT 'pending',
  responded_at TIMESTAMP NULL,
  UNIQUE KEY uq_event_attendee (event_id, email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_task_lists (
  id CHAR(36) NOT NULL PRIMARY KEY,
  domain_id CHAR(36) NOT NULL,
  owner_mailbox_id CHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  color VARCHAR(32) NOT NULL DEFAULT '#06122E',
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_task_list_owner (owner_mailbox_id),
  KEY idx_task_list_domain (domain_id, is_shared)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_tasks (
  id CHAR(36) NOT NULL PRIMARY KEY,
  list_id CHAR(36) NOT NULL,
  domain_id CHAR(36) NOT NULL,
  creator_mailbox_id CHAR(36) NOT NULL,
  assignee_mailbox_id CHAR(36) NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  status ENUM('todo', 'in_progress', 'completed') NOT NULL DEFAULT 'todo',
  priority ENUM('low', 'normal', 'high', 'urgent') NOT NULL DEFAULT 'normal',
  start_date VARCHAR(32) NULL,
  due_date VARCHAR(32) NULL,
  reminder_at VARCHAR(32) NULL,
  rrule VARCHAR(255) NULL,
  source_message_id CHAR(36) NULL,
  labels_json JSON NULL,
  version INT NOT NULL DEFAULT 1,
  completed_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_task_list_status (list_id, status),
  KEY idx_task_assignee (assignee_mailbox_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_task_subtasks (
  id CHAR(36) NOT NULL PRIMARY KEY,
  task_id CHAR(36) NOT NULL,
  title VARCHAR(255) NOT NULL,
  is_done BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_subtask_task (task_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_task_activity (
  id CHAR(36) NOT NULL PRIMARY KEY,
  task_id CHAR(36) NOT NULL,
  actor_mailbox_id CHAR(36) NOT NULL,
  action VARCHAR(64) NOT NULL,
  details_json JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task_activity_task (task_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
