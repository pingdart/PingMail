import fs from "node:fs";
import path from "node:path";

export type StorageDriver =
  | "local"
  | "aws_s3"
  | "gcs"
  | "pingdart_cloud"
  | "custom_s3";

export interface PrimaryStorageConfig {
  driver: StorageDriver;
  disable_local_storage: boolean;
  local_path: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  access_key: string;
  secret_key: string;
}

export function getStorageConfigPath(): string {
  return (
    process.env.STORAGE_CONFIG_PATH ??
    path.resolve(process.cwd(), "data/storage-settings.json")
  );
}

export function getDefaultStorageConfig(): PrimaryStorageConfig {
  return {
    driver: "local",
    disable_local_storage: false,
    local_path: process.env.MAIL_STORAGE_PATH ?? path.resolve(process.cwd(), "data/mail"),
    endpoint: "https://s3.amazonaws.com",
    region: "us-east-1",
    bucket: "",
    prefix: "mail-blobs/",
    access_key: "",
    secret_key: "",
  };
}

export function getStorageConfig(): PrimaryStorageConfig {
  const defaults = getDefaultStorageConfig();
  const cfgPath = getStorageConfigPath();
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(
        fs.readFileSync(cfgPath, "utf8")
      ) as Partial<PrimaryStorageConfig>;
      return { ...defaults, ...parsed };
    }
  } catch {
    // Fall back to defaults
  }
  return defaults;
}

export function saveStorageConfig(
  patch: Partial<PrimaryStorageConfig>
): PrimaryStorageConfig {
  const current = getStorageConfig();
  const next: PrimaryStorageConfig = {
    ...current,
    ...patch,
  };
  const cfgPath = getStorageConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}
