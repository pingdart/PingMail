import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, name, email, group_name, notes, created_at FROM contacts WHERE mailbox_id = ? ORDER BY name ASC",
    [auth.mailbox.id]
  );
  return ok({ contacts: rows });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: { name?: string; email?: string; group_name?: string; notes?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const name = (body.name ?? "").trim();
  if (!email.includes("@") || !name) {
    return fail("VALIDATION_ERROR", "name and valid email are required.", 400);
  }

  const id = crypto.randomUUID();
  await getPool().query(
    `INSERT INTO contacts (id, mailbox_id, name, email, group_name, notes)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE name = VALUES(name), group_name = VALUES(group_name), notes = VALUES(notes)`,
    [id, auth.mailbox.id, name, email, String(body.group_name ?? ""), String(body.notes ?? "")]
  );

  return ok({ contact: { id, name, email } }, 201);
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return fail("VALIDATION_ERROR", "id is required.", 400);

  await getPool().query("DELETE FROM contacts WHERE id = ? AND mailbox_id = ?", [
    id,
    auth.mailbox.id,
  ]);
  return ok({ deleted: true, id });
}
