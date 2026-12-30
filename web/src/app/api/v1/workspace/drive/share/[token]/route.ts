import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { verifyPassword } from "@/lib/crypto";
import { getPool } from "@/lib/db";
import { getDriveObject } from "@/lib/drive-storage";

async function loadShare(token: string) {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT s.id, s.file_id, s.password_hash, s.expires_at, s.allow_download,
            f.name, f.mime_type, f.size_bytes, f.storage_key, f.is_trashed
     FROM workspace_drive_shares s
     JOIN workspace_drive_files f ON f.id = s.file_id
     WHERE s.share_token = ?
     LIMIT 1`,
    [token]
  );
  return rows[0] ?? null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const share = await loadShare(token);
  if (!share || Boolean(share.is_trashed)) {
    return fail("NOT_FOUND", "Share link not found or expired.", 404);
  }
  if (share.expires_at && new Date(String(share.expires_at)).getTime() < Date.now()) {
    return fail("SHARE_EXPIRED", "This share link has expired.", 410);
  }

  const url = new URL(req.url);
  if (url.searchParams.get("download") === "1") {
    if (share.password_hash) {
      return fail("PASSWORD_REQUIRED", "Password verification required.", 401);
    }
    const bytes = await getDriveObject(String(share.storage_key));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": String(share.mime_type || "application/octet-stream"),
        "Content-Disposition": `attachment; filename="${String(share.name).replace(/"/g, "")}"`,
      },
    });
  }

  return ok({
    name: String(share.name),
    mime_type: String(share.mime_type),
    size_bytes: Number(share.size_bytes ?? 0),
    password_required: Boolean(share.password_hash),
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const share = await loadShare(token);
  if (!share || Boolean(share.is_trashed)) {
    return fail("NOT_FOUND", "Share link not found.", 404);
  }
  if (share.expires_at && new Date(String(share.expires_at)).getTime() < Date.now()) {
    return fail("SHARE_EXPIRED", "This share link has expired.", 410);
  }

  if (share.password_hash) {
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return fail("INVALID_JSON", "Invalid JSON body.", 400);
    }
    const password = typeof body.password === "string" ? body.password : "";
    const valid = await verifyPassword(String(share.password_hash), password);
    if (!valid) {
      return fail("INVALID_PASSWORD", "Incorrect share password.", 401);
    }
  }

  const bytes = await getDriveObject(String(share.storage_key));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": String(share.mime_type || "application/octet-stream"),
      "Content-Disposition": `attachment; filename="${String(share.name).replace(/"/g, "")}"`,
    },
  });
}
