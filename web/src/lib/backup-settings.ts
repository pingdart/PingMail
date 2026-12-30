import fs from "node:fs";
import path from "node:path";

export interface BackupSettings {
  auto_backup_enabled: boolean;
  schedule_time_utc: string;
  retention_days: number;
  encrypt_backups: boolean;
  local_path: string;

  s3_enabled: boolean;
  s3_endpoint: string;
  s3_region: string;
  s3_bucket: string;
  s3_prefix: string;
  s3_access_key: string;
  s3_secret_key: string;

  ftp_enabled: boolean;
  ftp_protocol: "ftp" | "ftps" | "sftp";
  ftp_host: string;
  ftp_port: number;
  ftp_username: string;
  ftp_password: string;
  ftp_remote_path: string;

  webhook_enabled: boolean;
  webhook_url: string;
  webhook_method: "POST" | "PUT";
  webhook_auth_header: string;
}

export function getBackupSettingsPath(): string {
  return (
    process.env.BACKUP_SETTINGS_PATH ??
    path.resolve(process.cwd(), "data/backup-settings.json")
  );
}

export function getDefaultBackupSettings(): BackupSettings {
  return {
    auto_backup_enabled: true,
    schedule_time_utc: "02:00",
    retention_days: 30,
    encrypt_backups: true,
    local_path: path.resolve(process.cwd(), "data/backups"),

    s3_enabled: false,
    s3_endpoint: "https://s3.amazonaws.com",
    s3_region: "us-east-1",
    s3_bucket: "",
    s3_prefix: "pingmail-backups/",
    s3_access_key: "",
    s3_secret_key: "",

    ftp_enabled: false,
    ftp_protocol: "sftp",
    ftp_host: "",
    ftp_port: 22,
    ftp_username: "",
    ftp_password: "",
    ftp_remote_path: "/backups/pingmail",

    webhook_enabled: false,
    webhook_url: "",
    webhook_method: "POST",
    webhook_auth_header: "",
  };
}

export function getBackupSettings(): BackupSettings {
  const defaults = getDefaultBackupSettings();
  const cfgPath = getBackupSettingsPath();
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as Partial<BackupSettings>;
      return {
        ...defaults,
        ...parsed,
        retention_days: Number(parsed.retention_days ?? defaults.retention_days) || 30,
        ftp_port: Number(parsed.ftp_port ?? defaults.ftp_port) || 22,
      };
    }
  } catch {
    // Fall back to defaults
  }
  return defaults;
}

export function saveBackupSettings(patch: Partial<BackupSettings>): BackupSettings {
  const current = getBackupSettings();
  const next: BackupSettings = {
    ...current,
    ...patch,
    retention_days: Number(patch.retention_days ?? current.retention_days) || 30,
    ftp_port: Number(patch.ftp_port ?? current.ftp_port) || 22,
  };
  const cfgPath = getBackupSettingsPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}
