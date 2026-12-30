import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

const ALLOWED_KEYS = [
  "mail_hostname",
  "timezone",
  "max_message_size_mb",
  "smtp_smarthost",
  "enforce_tls",
  "rate_limit_per_minute",
] as const;

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT setting_key, setting_value FROM server_settings"
  );
  const map = new Map<string, string>();
  for (const r of rows) {
    map.set(String(r.setting_key), String(r.setting_value));
  }

  return ok({
    settings: {
      mail_hostname: map.get("mail_hostname") ?? "mail.company.com",
      timezone: map.get("timezone") ?? "UTC",
      max_message_size_mb: Number(map.get("max_message_size_mb") ?? "25") || 25,
      smtp_smarthost: map.get("smtp_smarthost") ?? "",
      enforce_tls: map.get("enforce_tls") !== "false",
      rate_limit_per_minute: Number(map.get("rate_limit_per_minute") ?? "60") || 60,
    },
  });
}

export async function PUT(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const pool = getPool();
  for (const key of ALLOWED_KEYS) {
    if (body[key] !== undefined) {
      const value = String(body[key]).trim();
      await pool.query(
        `INSERT INTO server_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [key, value]
      );
    }
  }

  await pool
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'system.settings.updated', 'server_settings', 'global')",
      [crypto.randomUUID(), auth.user.id]
    )
    .catch(() => {});

  return ok({ saved: true });
}
