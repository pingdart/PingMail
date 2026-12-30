import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { getMailboxById } from "@/lib/mailboxes";
import { requireAdmin } from "@/lib/rbac";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const mailbox = await getMailboxById(id);
  if (!mailbox) return fail("NOT_FOUND", "Mailbox not found.", 404);

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT is_enabled, subject, body, starts_at, ends_at, updated_at FROM mailbox_autoresponders WHERE mailbox_id = ? LIMIT 1",
    [id]
  );

  return ok({
    autoresponder: rows[0] ?? {
      is_enabled: false,
      subject: "",
      body: "",
      starts_at: null,
      ends_at: null,
    },
  });
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const mailbox = await getMailboxById(id);
  if (!mailbox) return fail("NOT_FOUND", "Mailbox not found.", 404);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const isEnabled = Boolean(body.is_enabled);
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const messageBody = typeof body.body === "string" ? body.body : "";
  const startsAt = typeof body.starts_at === "string" && body.starts_at ? new Date(body.starts_at) : null;
  const endsAt = typeof body.ends_at === "string" && body.ends_at ? new Date(body.ends_at) : null;

  await getPool().query(
    `INSERT INTO mailbox_autoresponders (mailbox_id, is_enabled, subject, body, starts_at, ends_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       is_enabled = VALUES(is_enabled),
       subject = VALUES(subject),
       body = VALUES(body),
       starts_at = VALUES(starts_at),
       ends_at = VALUES(ends_at)`,
    [id, isEnabled, subject, messageBody, startsAt, endsAt]
  );

  await getPool().query(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mailbox.autoresponder.updated', 'mailbox', ?, ?)",
    [crypto.randomUUID(), auth.user.id, id, JSON.stringify({ is_enabled: isEnabled })]
  );

  return ok({ updated: true, is_enabled: isEnabled });
}
