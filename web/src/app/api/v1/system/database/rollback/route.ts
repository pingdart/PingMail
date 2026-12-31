import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getActiveDbDriver } from "@/lib/db";
import { rollbackToSqlite, type RollbackMode } from "@/lib/mysql-migration";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdmin } from "@/lib/rbac";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const rl = checkRateLimit(`sqlite-rollback:${auth.user.id}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many rollback attempts. Try again in ${rl.retryAfterSeconds}s.`,
      429
    );
  }

  const activeDriver = await getActiveDbDriver(true);
  if (activeDriver !== "mysql") {
    return fail("NOT_ON_MYSQL", "Application is already running on SQLite.", 409);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const modeRaw = typeof body.mode === "string" ? body.mode : "keep_sqlite";
  if (
    modeRaw !== "keep_sqlite" &&
    modeRaw !== "restore_backup" &&
    modeRaw !== "sync_from_mysql"
  ) {
    return fail("VALIDATION_ERROR", "Invalid rollback mode.", 400);
  }
  const mode: RollbackMode = modeRaw;
  const backupPath = typeof body.backup_path === "string" ? body.backup_path : undefined;

  try {
    const result = await rollbackToSqlite({
      mode,
      backupPath,
      actorId: auth.user.id,
    });
    return ok({ rollback: result });
  } catch (err) {
    return fail(
      "ROLLBACK_FAILED",
      err instanceof Error ? err.message : "Failed to roll back to SQLite.",
      500
    );
  }
}
