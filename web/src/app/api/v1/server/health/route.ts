import net from "node:net";
import { ok } from "@/lib/api-response";
import { getActiveDbDriver, isMysqlReachable } from "@/lib/db";
import { getInternalApiUrl, getRedisUrl, getRuntimeConfig } from "@/lib/runtime-config";
import { getSqliteDb } from "@/lib/sqlite-adapter";

async function checkDatabase(): Promise<{
  mysql: string;
  sqlite: string;
  database: string;
  database_engine: "mysql" | "sqlite";
}> {
  const cfg = getRuntimeConfig();
  if (cfg.db_driver === "sqlite") {
    let sqliteStatus = "unreachable";
    try {
      getSqliteDb().prepare("SELECT 1").get();
      sqliteStatus = "healthy";
    } catch {
      sqliteStatus = "unreachable";
    }
    return {
      mysql: "disabled",
      sqlite: sqliteStatus,
      database: sqliteStatus,
      database_engine: "sqlite",
    };
  }

  const mysqlOk = await isMysqlReachable();
  if (mysqlOk) {
    return {
      mysql: "healthy",
      sqlite: "standby",
      database: "healthy",
      database_engine: "mysql",
    };
  }

  if (cfg.db_driver === "mysql") {
    return {
      mysql: "unreachable",
      sqlite: "standby",
      database: "unreachable",
      database_engine: "mysql",
    };
  }

  let sqliteStatus = "unreachable";
  try {
    getSqliteDb().prepare("SELECT 1").get();
    sqliteStatus = "healthy";
  } catch {
    sqliteStatus = "unreachable";
  }

  const activeDriver = await getActiveDbDriver(true);
  return {
    mysql: "unreachable",
    sqlite: sqliteStatus,
    database: sqliteStatus === "healthy" ? "healthy" : "unreachable",
    database_engine: activeDriver,
  };
}

async function checkRedis(): Promise<string> {
  const redisUrl = getRedisUrl();
  let host = "127.0.0.1";
  let port = 6379;

  if (redisUrl) {
    try {
      const parsed = new URL(redisUrl);
      host = parsed.hostname || host;
      port = Number(parsed.port || port);
    } catch {
      return "misconfigured";
    }
  }

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 1000 });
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
}

async function checkRustEngine(): Promise<string> {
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
  const [dbStatus, redisStatus, engineStatus] = await Promise.all([
    checkDatabase(),
    checkRedis(),
    checkRustEngine(),
  ]);

  return ok({
    control_plane: "healthy",
    mysql: dbStatus.mysql,
    sqlite: dbStatus.sqlite,
    database: dbStatus.database,
    database_engine: dbStatus.database_engine,
    redis: redisStatus,
    mail_engine: engineStatus,
    version: process.env.APP_VERSION ?? "0.1.0",
  });
}
