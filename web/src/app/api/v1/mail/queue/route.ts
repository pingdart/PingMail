import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") ?? "all";
  const q = (url.searchParams.get("q") ?? "").trim();

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (status !== "all") {
    conditions.push("status = ?");
    params.push(status);
  }
  if (q) {
    conditions.push("(recipient LIKE ? OR trace_id LIKE ? OR message_id LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, message_id, recipient, trace_id, delivery_engine, status, attempts AS attempt_count, max_attempts, next_attempt_at, last_error, created_at, updated_at
     FROM mail_queue ${where}
     ORDER BY created_at DESC LIMIT 100`,
    params
  );

  const [[counts]] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'delivering' THEN 1 ELSE 0 END) AS delivering,
       SUM(CASE WHEN status IN ('sent', 'delivered') THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status = 'dlq' THEN 1 ELSE 0 END) AS dlq
     FROM mail_queue`
  );

  return ok({
    items: rows,
    counts: {
      total: Number(counts?.total ?? 0),
      pending: Number(counts?.pending ?? 0),
      delivering: Number(counts?.delivering ?? 0),
      delivered: Number(counts?.delivered ?? 0),
      failed: Number(counts?.failed ?? 0),
      dlq: Number(counts?.dlq ?? 0),
    },
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: { id?: string; action?: "retry" | "cancel" };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Invalid JSON.", 400);
  }

  if (!body.id || (body.action !== "retry" && body.action !== "cancel")) {
    return fail("VALIDATION_ERROR", "id and action (retry|cancel) are required.", 400);
  }

  const pool = getPool();
  if (body.action === "retry") {
    await pool.query(
      "UPDATE mail_queue SET status = 'pending', next_attempt_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [body.id]
    );
  } else {
    await pool.query(
      "UPDATE mail_queue SET status = 'failed', last_error = 'Cancelled by administrator', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [body.id]
    );
  }

  await pool
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, ?, 'mail_queue', ?)",
      [crypto.randomUUID(), auth.user.id, `queue.${body.action}`, body.id]
    )
    .catch(() => {});

  return ok({ updated: true });
}
