import type mysql from "mysql2/promise";
import { getActiveDbDriver, getPool } from "./db.ts";

export interface SetupStatus {
  completed: boolean;
  dbReady: boolean;
  driver: "mysql" | "sqlite";
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string };
  if (e.code === "ER_NO_SUCH_TABLE") return true;
  if (typeof e.message === "string" && /no such table/i.test(e.message)) return true;
  return false;
}

export async function getSetupStatus(): Promise<SetupStatus> {
  const driver = await getActiveDbDriver(true);
  const pool = getPool();

  try {
    await pool.query("SELECT 1");
  } catch {
    return { completed: false, dbReady: false, driver };
  }

  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT setting_value FROM server_settings WHERE setting_key = 'setup_completed' LIMIT 1"
    );
    if (rows[0]?.setting_value === "true") {
      return { completed: true, dbReady: true, driver };
    }
  } catch (err) {
    if (isMissingTableError(err)) {
      return { completed: false, dbReady: true, driver };
    }
    return { completed: false, dbReady: false, driver };
  }

  // Fallback check: if admin/user rows already exist, setup was completed
  try {
    const [userRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM users"
    );
    if (Number(userRows[0]?.cnt ?? 0) > 0) {
      return { completed: true, dbReady: true, driver };
    }
  } catch (err) {
    if (!isMissingTableError(err)) {
      return { completed: false, dbReady: false, driver };
    }
  }

  return { completed: false, dbReady: true, driver };
}
