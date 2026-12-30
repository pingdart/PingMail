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
    "SELECT id, version, to_addrs, cc_addrs, bcc_addrs, subject, html_body, text_body, in_reply_to, updated_at FROM mail_drafts WHERE mailbox_id = ? ORDER BY updated_at DESC LIMIT 50",
    [auth.mailbox.id]
  );

  return ok({ drafts: rows });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const id = crypto.randomUUID();
  await getPool().query(
    `INSERT INTO mail_drafts (id, mailbox_id, version, to_addrs, cc_addrs, bcc_addrs, subject, html_body, text_body, in_reply_to)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      auth.mailbox.id,
      String(body.to_addrs ?? ""),
      String(body.cc_addrs ?? ""),
      String(body.bcc_addrs ?? ""),
      String(body.subject ?? ""),
      String(body.html_body ?? ""),
      String(body.text_body ?? ""),
      typeof body.in_reply_to === "string" ? body.in_reply_to : null,
    ]
  );

  return ok({ draft: { id, version: 1 } }, 201);
}
