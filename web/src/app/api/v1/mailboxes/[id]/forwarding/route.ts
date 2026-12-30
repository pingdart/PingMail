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
    "SELECT id, forward_to, keep_copy, is_active, created_at FROM mailbox_forwarding WHERE mailbox_id = ? ORDER BY forward_to ASC",
    [id]
  );

  return ok({ rules: rows });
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

  const forwardTo =
    typeof body.forward_to === "string" ? body.forward_to.trim().toLowerCase() : "";
  const keepCopy = typeof body.keep_copy === "boolean" ? body.keep_copy : true;

  if (!forwardTo || !forwardTo.includes("@")) {
    return fail("VALIDATION_ERROR", "Valid forward_to email is required.", 400);
  }
  if (forwardTo === mailbox.email) {
    return fail("FORWARDING_LOOP", "Cannot forward a mailbox to itself.", 409);
  }

  const ruleId = crypto.randomUUID();
  try {
    await getPool().query(
      "INSERT INTO mailbox_forwarding (id, mailbox_id, forward_to, keep_copy, is_active) VALUES (?, ?, ?, ?, TRUE)",
      [ruleId, id, forwardTo, keepCopy]
    );
    return ok(
      { rule: { id: ruleId, forward_to: forwardTo, keep_copy: keepCopy, is_active: true } },
      201
    );
  } catch {
    return fail("RULE_EXISTS", "Forwarding rule already exists.", 409);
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
  const ruleId = url.searchParams.get("rule_id");
  if (!ruleId) return fail("VALIDATION_ERROR", "rule_id is required.", 400);

  await getPool().query(
    "DELETE FROM mailbox_forwarding WHERE id = ? AND mailbox_id = ?",
    [ruleId, id]
  );
  return ok({ deleted: true, rule_id: ruleId });
}
