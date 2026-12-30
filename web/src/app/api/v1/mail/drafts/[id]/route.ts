import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const expectedVersion = Number(body.expected_version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return fail("VALIDATION_ERROR", "expected_version is required for optimistic concurrency.", 400);
  }

  const { id } = await context.params;
  const [result] = await getPool().query<mysql.ResultSetHeader>(
    `UPDATE mail_drafts
     SET to_addrs = ?, cc_addrs = ?, bcc_addrs = ?, subject = ?, html_body = ?, text_body = ?, version = version + 1
     WHERE id = ? AND mailbox_id = ? AND version = ?`,
    [
      String(body.to_addrs ?? ""),
      String(body.cc_addrs ?? ""),
      String(body.bcc_addrs ?? ""),
      String(body.subject ?? ""),
      String(body.html_body ?? ""),
      String(body.text_body ?? ""),
      id,
      auth.mailbox.id,
      expectedVersion,
    ]
  );

  if (result.affectedRows === 0) {
    return fail(
      "DRAFT_CONFLICT",
      "Draft was modified in another session or does not exist.",
      409
    );
  }

  return ok({ id, version: expectedVersion + 1 });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  await getPool().query("DELETE FROM mail_drafts WHERE id = ? AND mailbox_id = ?", [
    id,
    auth.mailbox.id,
  ]);
  return ok({ deleted: true, id });
}
