import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { canSafelyRestoreSnapshot } from "@/lib/backup";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: { backup_id?: string; force_overwrite_newer_mail?: boolean } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  if (!body.backup_id) {
    return fail("VALIDATION_ERROR", "backup_id is required.", 400);
  }

  const pool = getPool();
  const [[backup]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id, created_at, status FROM backup_jobs WHERE id = ? LIMIT 1",
    [body.backup_id]
  );
  if (!backup) return fail("NOT_FOUND", "Backup job not found.", 404);

  const [[latestMail]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT MAX(received_at) AS latest_at FROM messages"
  );
  const latestAt = latestMail?.latest_at ? new Date(latestMail.latest_at).toISOString() : null;

  const check = canSafelyRestoreSnapshot(
    new Date(backup.created_at).toISOString(),
    latestAt,
    Boolean(body.force_overwrite_newer_mail)
  );

  if (!check.allowed) {
    return fail("RESTORE_BLOCKED_NEWER_MAIL", check.reason ?? "Restore blocked.", 409);
  }

  await pool.query(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'system.backup.restore_verified', 'backup_job', ?)",
    [crypto.randomUUID(), auth.user.id, body.backup_id]
  );

  return ok({ restore_ready: true, backup_id: body.backup_id });
}
