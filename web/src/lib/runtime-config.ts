import fs from "node:fs";
import path from "node:path";

export type DbDriverMode = "auto" | "mysql" | "sqlite";

export interface RuntimeConfig {
  db_driver: DbDriverMode;
  mysql_host: string;
  mysql_port: number;
  mysql_database: string;
  mysql_user: string;
  mysql_password: string;
  mysql_ssl: boolean;
  sqlite_path: string;
  internal_api_url: string;
  internal_api_secret: string;
  redis_url: string;
}

export function getRuntimeConfigPath(): string {
  return (
    process.env.RUNTIME_CONFIG_PATH ??
    path.resolve(process.cwd(), "data/runtime-config.json")
  );
}

function getEnvDefaults(): RuntimeConfig {
  const envDriver = process.env.DB_DRIVER;
  const db_driver: DbDriverMode =
    envDriver === "mysql" || envDriver === "sqlite" ? envDriver : "auto";

  const redisHost = process.env.REDIS_HOST ?? "127.0.0.1";
  const redisPort = process.env.REDIS_PORT ?? "6379";

  return {
    db_driver,
    mysql_host: process.env.MYSQL_HOST ?? "127.0.0.1",
    mysql_port: Number(process.env.MYSQL_PORT ?? "3306"),
    mysql_database: process.env.MYSQL_DATABASE ?? "pingdart_mail",
    mysql_user: process.env.MYSQL_USER ?? "pingdart",
    mysql_password: process.env.MYSQL_PASSWORD ?? "",
    mysql_ssl: process.env.MYSQL_SSL === "true",
    sqlite_path:
      process.env.SQLITE_PATH ?? path.resolve(process.cwd(), "data/pingmail.sqlite"),
    internal_api_url: process.env.INTERNAL_API_URL ?? "http://127.0.0.1:8080",
    internal_api_secret: process.env.INTERNAL_API_SECRET ?? "",
    redis_url: process.env.REDIS_URL ?? `redis://${redisHost}:${redisPort}`,
  };
}

export function getRuntimeConfig(): RuntimeConfig {
  const defaults = getEnvDefaults();
  // Respect explicit test overrides for SQLite path / driver
  if (process.env.DB_DRIVER === "sqlite" && process.env.SQLITE_PATH) {
    return defaults;
  }
  const cfgPath = getRuntimeConfigPath();
  try {
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<RuntimeConfig>;
      return {
        ...defaults,
        ...parsed,
        mysql_port: Number(parsed.mysql_port ?? defaults.mysql_port) || 3306,
      };
    }
  } catch {
    // Ignore malformed runtime config and fall back to env defaults
  }
  return defaults;
}

export function saveRuntimeConfig(patch: Partial<RuntimeConfig>): RuntimeConfig {
  const current = getRuntimeConfig();
  const next: RuntimeConfig = {
    ...current,
    ...patch,
    mysql_port: Number(patch.mysql_port ?? current.mysql_port) || 3306,
  };
  const cfgPath = getRuntimeConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

export function getInternalApiUrl(): string {
  return getRuntimeConfig().internal_api_url.replace(/\/+$/, "");
}

export function getRedisUrl(): string {
  return getRuntimeConfig().redis_url;
}
