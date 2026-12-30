import net from "node:net";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool, isMysqlReachable, resetDbPools } from "@/lib/db";
import {
  getInternalApiUrl,
  getRedisUrl,
  getRuntimeConfig,
  saveRuntimeConfig,
  type DbDriverMode,
} from "@/lib/runtime-config";
import { getSqliteDb } from "@/lib/sqlite-adapter";

async function isSetupCompleted(): Promise<boolean> {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT setting_value FROM server_settings WHERE setting_key = 'setup_completed' LIMIT 1"
    );
    return rows[0]?.setting_value === "true";
  } catch {
    return false;
  }
}

async function checkRedisStatus(): Promise<string> {
  const redisUrl = getRedisUrl();
  try {
    const parsed = new URL(redisUrl);
    const host = parsed.hostname || "127.0.0.1";
    const port = Number(parsed.port || "6379");
    return await new Promise((resolve) => {
      const socket = net.createConnection({ host, port, timeout: 1500 });
      socket.on("connect", () => {
        socket.destroy();
        resolve("healthy");
      });
      socket.on("timeout", () => {
        socket.destroy();
        resolve("unreachable");
      });
      socket.on("error", () => {
        socket.destroy();
        resolve("unreachable");
      });
    });
  } catch {
    return "misconfigured";
  }
}

async function checkEngineStatus(): Promise<string> {
  const internalUrl = getInternalApiUrl();
  try {
    const res = await fetch(`${internalUrl}/internal/health`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    return res.ok ? "healthy" : `degraded (${res.status})`;
  } catch {
    return "unreachable";
  }
}

export async function GET() {
  if (await isSetupCompleted()) {
    return fail("SETUP_LOCKED", "Setup is locked. Sign in as admin to modify connections.", 409);
  }
  const cfg = getRuntimeConfig();
  return ok({
    db_driver: cfg.db_driver,
    mysql_host: cfg.mysql_host,
    mysql_port: cfg.mysql_port,
    mysql_database: cfg.mysql_database,
    mysql_user: cfg.mysql_user,
    has_mysql_password: cfg.mysql_password.length > 0,
    sqlite_path: cfg.sqlite_path,
    internal_api_url: cfg.internal_api_url,
    has_internal_secret: cfg.internal_api_secret.length > 0,
    redis_url: cfg.redis_url,
  });
}

export async function POST(req: Request) {
  if (await isSetupCompleted()) {
    return fail("SETUP_LOCKED", "Setup is locked. Connections cannot be changed here.", 409);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const dbDriverRaw = typeof body.db_driver === "string" ? body.db_driver : "auto";
  if (dbDriverRaw !== "auto" && dbDriverRaw !== "mysql" && dbDriverRaw !== "sqlite") {
    return fail("VALIDATION_ERROR", "db_driver must be auto, mysql, or sqlite.", 400);
  }
  const db_driver: DbDriverMode = dbDriverRaw;

  const internalApiUrl =
    typeof body.internal_api_url === "string" ? body.internal_api_url.trim() : "";
  if (internalApiUrl) {
    try {
      const parsed = new URL(internalApiUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return fail("VALIDATION_ERROR", "Engine URL must use http:// or https://.", 400);
      }
    } catch {
      return fail("VALIDATION_ERROR", "Invalid Rust Engine URL.", 400);
    }
  }

  const redisUrl = typeof body.redis_url === "string" ? body.redis_url.trim() : "";
  if (redisUrl) {
    try {
      const parsed = new URL(redisUrl);
      if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
        return fail("VALIDATION_ERROR", "Redis URL must use redis:// or rediss://.", 400);
      }
    } catch {
      return fail("VALIDATION_ERROR", "Invalid Redis URL.", 400);
    }
  }

  const current = getRuntimeConfig();
  const mysqlPort = Number(body.mysql_port ?? current.mysql_port);
  if (!Number.isInteger(mysqlPort) || mysqlPort < 1 || mysqlPort > 65535) {
    return fail("VALIDATION_ERROR", "MySQL port must be between 1 and 65535.", 400);
  }

  saveRuntimeConfig({
    db_driver,
    mysql_host:
      typeof body.mysql_host === "string" && body.mysql_host.trim()
        ? body.mysql_host.trim()
        : current.mysql_host,
    mysql_port: mysqlPort,
    mysql_database:
      typeof body.mysql_database === "string" && body.mysql_database.trim()
        ? body.mysql_database.trim()
        : current.mysql_database,
    mysql_user:
      typeof body.mysql_user === "string" && body.mysql_user.trim()
        ? body.mysql_user.trim()
        : current.mysql_user,
    mysql_password:
      typeof body.mysql_password === "string" && body.mysql_password.length > 0
        ? body.mysql_password
        : current.mysql_password,
    sqlite_path:
      typeof body.sqlite_path === "string" && body.sqlite_path.trim()
        ? body.sqlite_path.trim()
        : current.sqlite_path,
    internal_api_url: internalApiUrl || current.internal_api_url,
    internal_api_secret:
      typeof body.internal_api_secret === "string" && body.internal_api_secret.length > 0
        ? body.internal_api_secret
        : current.internal_api_secret,
    redis_url: redisUrl || current.redis_url,
  });

  await resetDbPools();

  let mysqlStatus = "disabled";
  let sqliteStatus = "standby";
  let databaseStatus = "unreachable";
  let databaseEngine: "mysql" | "sqlite" = "sqlite";

  if (db_driver === "sqlite") {
    try {
      getSqliteDb().prepare("SELECT 1").get();
      sqliteStatus = "healthy";
      databaseStatus = "healthy";
    } catch {
      sqliteStatus = "unreachable";
    }
  } else if (await isMysqlReachable()) {
    mysqlStatus = "healthy";
    databaseStatus = "healthy";
    databaseEngine = "mysql";
  } else if (db_driver === "mysql") {
    mysqlStatus = "unreachable";
    databaseEngine = "mysql";
  } else {
    mysqlStatus = "unreachable";
    try {
      getSqliteDb().prepare("SELECT 1").get();
      sqliteStatus = "healthy";
      databaseStatus = "healthy";
    } catch {
      sqliteStatus = "unreachable";
    }
  }

  const [redisStatus, engineStatus] = await Promise.all([
    checkRedisStatus(),
    checkEngineStatus(),
  ]);

  return ok({
    saved: true,
    health: {
      mysql: mysqlStatus,
      sqlite: sqliteStatus,
      database: databaseStatus,
      database_engine: databaseEngine,
      redis: redisStatus,
      mail_engine: engineStatus,
    },
  });
}
