-- Widen dkim_keys.private_key_path to TEXT so AES-256-GCM encrypted RSA-2048 PEM keys fit cleanly.
ALTER TABLE dkim_keys MODIFY COLUMN private_key_path TEXT NOT NULL;
