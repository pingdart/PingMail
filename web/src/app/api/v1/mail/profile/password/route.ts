import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: { current_password?: string; new_password?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const currentPassword = String(body.current_password ?? "");
  const newPassword = String(body.new_password ?? "");

  if (!currentPassword) {
    return fail("VALIDATION_ERROR", "Current password is required.", 400);
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    return fail("VALIDATION_ERROR", "New password must be between 8 and 128 characters.", 400);
  }

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT password_hash FROM mailboxes WHERE id = ? LIMIT 1",
    [auth.mailbox.id]
  );

  const row = rows[0];
  if (!row) {
    return fail("NOT_FOUND", "Mailbox not found.", 404);
  }

  const valid = await verifyPassword(String(row.password_hash), currentPassword);
  if (!valid) {
    return fail("INVALID_PASSWORD", "Current password is incorrect.", 401);
  }

  const nextHash = await hashPassword(newPassword);
  await pool.query("UPDATE mailboxes SET password_hash = ? WHERE id = ?", [
    nextHash,
    auth.mailbox.id,
  ]);

  return ok({ updated: true });
}
