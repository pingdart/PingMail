import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { buildMailboxEmail, getMailboxById } from "@/lib/mailboxes";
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
    "SELECT id, source_email, is_active, created_at FROM mailbox_aliases WHERE target_mailbox_id = ? ORDER BY source_email ASC",
    [id]
  );

  return ok({ aliases: rows });
}

export async function POST(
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

  const rawSource = typeof body.source_email === "string" ? body.source_email : "";
  const domainName = mailbox.email.split("@")[1];
  let sourceEmail: string;
  try {
    sourceEmail = buildMailboxEmail(rawSource, domainName);
  } catch {
    return fail("VALIDATION_ERROR", "Alias must be a valid address on the mailbox domain.", 400);
  }

  if (sourceEmail === mailbox.email) {
    return fail("ALIAS_LOOP", "Alias cannot point to itself.", 409);
  }

  const aliasId = crypto.randomUUID();
  try {
    await getPool().query(
      "INSERT INTO mailbox_aliases (id, domain_id, source_email, target_mailbox_id, is_active) VALUES (?, ?, ?, ?, TRUE)",
      [aliasId, mailbox.domain_id, sourceEmail, id]
    );
    await getPool().query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mailbox.alias.created', 'mailbox', ?, ?)",
      [crypto.randomUUID(), auth.user.id, id, JSON.stringify({ source_email: sourceEmail })]
    );
    return ok({ alias: { id: aliasId, source_email: sourceEmail, is_active: true } }, 201);
  } catch {
    return fail("ALIAS_EXISTS", "Alias address already exists.", 409);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const url = new URL(req.url);
  const aliasId = url.searchParams.get("alias_id");
  if (!aliasId) return fail("VALIDATION_ERROR", "alias_id is required.", 400);

  await getPool().query(
    "DELETE FROM mailbox_aliases WHERE id = ? AND target_mailbox_id = ?",
    [aliasId, id]
  );
  return ok({ deleted: true, alias_id: aliasId });
}
