import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.email, m.display_name, m.quota_mb, m.status, m.created_at,
            COALESCE(u.used_bytes, 0) AS used_bytes
     FROM mailboxes m
     LEFT JOIN mailbox_usage u ON u.mailbox_id = m.id
     WHERE m.id = ?
     LIMIT 1`,
    [auth.mailbox.id]
  );
  const mailbox = rows[0];
  if (!mailbox) {
    return fail("NOT_FOUND", "Mailbox not found.", 404);
  }

  const [avatarRows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT setting_value FROM system_settings WHERE setting_key = ? LIMIT 1",
    [`mailbox_avatar:${auth.mailbox.id}`]
  );

  let avatarUrl: string | null = null;
  if (avatarRows[0]?.setting_value) {
    try {
      const meta = JSON.parse(String(avatarRows[0].setting_value)) as { updatedAt?: number };
      avatarUrl = `/api/v1/mail/profile/avatar?v=${meta.updatedAt ?? Date.now()}`;
    } catch {
      avatarUrl = `/api/v1/mail/profile/avatar?v=${Date.now()}`;
    }
  }

  return ok({
    profile: {
      id: String(mailbox.id),
      email: String(mailbox.email),
      display_name: String(mailbox.display_name ?? ""),
      quota_mb: Number(mailbox.quota_mb ?? 5120),
      used_bytes: Number(mailbox.used_bytes ?? 0),
      status: String(mailbox.status ?? "active"),
      created_at: mailbox.created_at,
      avatar_url: avatarUrl,
    },
  });
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: { display_name?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const displayName = String(body.display_name ?? "").trim().slice(0, 120);
  if (!displayName) {
    return fail("VALIDATION_ERROR", "Display name is required.", 400);
  }

  await getPool().query("UPDATE mailboxes SET display_name = ? WHERE id = ?", [
    displayName,
    auth.mailbox.id,
  ]);

  return ok({ updated: true, display_name: displayName });
}
