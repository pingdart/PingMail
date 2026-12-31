-- PingMail — Forward-Only Migration 0015: Track Delivery Engine on Mail Queue & Messages

ALTER TABLE mail_queue
  ADD COLUMN delivery_engine VARCHAR(32) NOT NULL DEFAULT 'rust' AFTER trace_id;

ALTER TABLE messages
  ADD COLUMN delivery_engine VARCHAR(32) NOT NULL DEFAULT 'rust' AFTER trace_id;
