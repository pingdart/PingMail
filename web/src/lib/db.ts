 import mysql from "mysql2/promise";
import { createSqlitePool, type DbConnectionLike, type DbPoolLike } from "./sqlite-adapter.ts";
import { createSqlitePool, type DbConnectionLike, type DbPoolLike } from "./sqlite-adapter.ts";

let mysqlPool: mysql.Pool | null = null;
let sqlitePool: DbPoolLike | null = null;
let cachedDriver: { driver: "mysql" | "sqlite"; checkedAt: number } | null = null;

const DRIVER_CACHE_TTL_MS = 10_000;

export function getDbConfig() {
  return {
    host: process.env.MYSQL_HOST ?? "127.0.0.1",
    port: Number(process.env.MYSQL_PORT ?? "3306"),
    database: process.env.MYSQL_DATABASE ?? "pingdart_mail",
    user: process.env.MYSQL_USER ?? "pingdart",
    password: process.env.MYSQL_PASSWORD ?? "",
  };
}

export function getMysqlPool(): mysql.Pool {
  if (!mysqlPool) {
    const cfg = getDbConfig();
    mysqlPool = mysql.createPool({
      ...cfg,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 1000,
      charset: "utf8mb4",
    });
  }
  return mysqlPool;
}

export async function isMysqlReachable(): Promise<boolean> {
  if (process.env.DB_DRIVER === "sqlite") {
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
  if (process.env.DB_DRIVER === "sqlite") {
    return "sqlite";
  }
  if (process.env.DB_DRIVER === "mysql") {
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
      if (mysqlPool) {
        await mysqlPool.end();
        mysqlPool = null;
      }
    },
  };
  return proxy as unknown as mysql.Pool;
}
