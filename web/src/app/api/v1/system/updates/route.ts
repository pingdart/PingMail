import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  try {
    const pool = getPool();
    const [latestUpdateRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT id, target_version, image_digest, state, error_message, started_at, updated_at FROM system_updates ORDER BY started_at DESC LIMIT 5"
    );
    const [latestMigrationRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT version, status, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 1"
    );

    const latestUpdate = latestUpdateRows[0] ?? null;
    const currentMigration = latestMigrationRows[0]?.version ?? null;

    return ok({
      current_version: process.env.APP_VERSION ?? "0.1.0",
      current_migration: currentMigration,
      active_update: latestUpdate,
      history: latestUpdateRows,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to query update state";
    return fail("UPDATES_QUERY_ERROR", message, 500);
  }
}
