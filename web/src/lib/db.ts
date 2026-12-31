import mysql from "mysql2/promise";
import { getRuntimeConfig } from "./runtime-config.ts";
import { createSqlitePool, type DbConnectionLike, type DbPoolLike } from "./sqlite-adapter.ts";

let mysqlPool: mysql.Pool | null = null;
let sqlitePool: DbPoolLike | null = null;
let cachedDriver: { driver: "mysql" | "sqlite"; checkedAt: number } | null = null;

const DRIVER_CACHE_TTL_MS = 60_000;

export function getDbConfig() {
  const cfg = getRuntimeConfig();
  return {
    host: cfg.mysql_host,
    port: cfg.mysql_port,
    database: cfg.mysql_database,
    user: cfg.mysql_user,
    password: cfg.mysql_password,
    ...(cfg.mysql_ssl
      ? { ssl: { rejectUnauthorized: true } }
      : { allowPublicKeyRetrieval: true }),
  };
}

export async function resetDbPools(): Promise<void> {
  cachedDriver = null;
  sqlitePool = null;
  if (mysqlPool) {
    const old = mysqlPool;
    mysqlPool = null;
    await old.end().catch(() => {});
  }
}

export function getMysqlPool(): mysql.Pool {
  if (!mysqlPool) {
    const cfg = getDbConfig();
    mysqlPool = mysql.createPool({
      ...cfg,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 15000,
      charset: "utf8mb4",
    });
  }
  return mysqlPool;
}

export async function isMysqlReachable(): Promise<boolean> {
  if (getRuntimeConfig().db_driver === "sqlite") {
    return false;
  }
  try {
    await getMysqlPool().query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

export async function getActiveDbDriver(forceRefresh = false): Promise<"mysql" | "sqlite"> {
  const configured = getRuntimeConfig().db_driver;
  if (configured === "sqlite") {
    return "sqlite";
  }
  if (configured === "mysql") {
    return "mysql";
  }
  if (!forceRefresh && cachedDriver && Date.now() - cachedDriver.checkedAt < DRIVER_CACHE_TTL_MS) {
    return cachedDriver.driver;
  }
  const reachable = await isMysqlReachable();
  const driver: "mysql" | "sqlite" = reachable ? "mysql" : "sqlite";
  cachedDriver = { driver, checkedAt: Date.now() };
  return driver;
}

async function resolvePool(): Promise<DbPoolLike> {
  const driver = await getActiveDbDriver();
  if (driver === "mysql") {
    return getMysqlPool() as unknown as DbPoolLike;
  }
  if (!sqlitePool) {
    sqlitePool = createSqlitePool();
  }
  return sqlitePool;
}

export function getPool(): mysql.Pool {
  const proxy: DbPoolLike = {
    async query<T = Record<string, unknown>[]>(sql: string, params?: unknown[]) {
      const target = await resolvePool();
      return target.query<T>(sql, params);
    },
    async getConnection(): Promise<DbConnectionLike> {
      const target = await resolvePool();
      return target.getConnection();
    },
    async end() {
      await resetDbPools();
    },
  };
  return proxy as unknown as mysql.Pool;
}
