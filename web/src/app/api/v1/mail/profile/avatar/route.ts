import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";
import { publishDomainEvent } from "@/lib/realtime-bus";

const AVATARS_ROOT = path.resolve(
  process.env.AVATARS_DIR ?? path.join(process.cwd(), "data", "avatars")
);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT setting_value FROM server_settings WHERE setting_key = ? LIMIT 1",
    [`mailbox_avatar:${auth.mailbox.id}`]
  );

  if (!rows[0]?.setting_value) {
    return fail("NOT_FOUND", "No profile picture set.", 404);
  }

  let meta: { filePath?: string; contentType?: string };
  try {
    meta = JSON.parse(String(rows[0].setting_value)) as typeof meta;
  } catch {
    return fail("NOT_FOUND", "Invalid avatar metadata.", 404);
  }

  const resolved = meta.filePath ? path.resolve(meta.filePath) : "";
  if (!resolved || !resolved.startsWith(`${AVATARS_ROOT}${path.sep}`)) {
    return fail("FORBIDDEN", "Invalid avatar path.", 403);
  }

  try {
    const bytes = await fs.readFile(resolved);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": meta.contentType || "image/png",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return fail("NOT_FOUND", "Avatar image missing from storage.", 404);
  }
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return fail("INVALID_FORM", "Request must be multipart/form-data.", 400);
  }

  const file = formData.get("avatar");
  if (!(file instanceof File) || file.size === 0) {
    return fail("VALIDATION_ERROR", "Please select an image file.", 400);
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return fail("FILE_TOO_LARGE", "Profile picture must be 5 MB or smaller.", 413);
  }

  const contentType = file.type.toLowerCase();
  const ext = ALLOWED_MIME[contentType];
  if (!ext) {
    return fail("UNSUPPORTED_MEDIA", "Only JPG, PNG, WebP, or GIF images are allowed.", 400);
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const filePath = path.join(AVATARS_ROOT, `${auth.mailbox.id}.${ext}`);
  await fs.mkdir(AVATARS_ROOT, { recursive: true });
  await fs.writeFile(filePath, buf);

  const updatedAt = Date.now();
  const metaValue = JSON.stringify({ filePath, contentType, updatedAt });
  await getPool().query(
    `INSERT INTO server_settings (setting_key, setting_value)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [`mailbox_avatar:${auth.mailbox.id}`, metaValue]
  );

  publishDomainEvent(auth.mailbox.domain_id, {
    type: "profile_updated",
    app_key: "mail",
    data: { email: auth.mailbox.email, updatedAt },
  });

  return ok({
    avatar_url: `/api/v1/mail/profile/avatar?v=${updatedAt}`,
  });
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT setting_value FROM server_settings WHERE setting_key = ? LIMIT 1",
    [`mailbox_avatar:${auth.mailbox.id}`]
  );

  if (rows[0]?.setting_value) {
    try {
      const meta = JSON.parse(String(rows[0].setting_value)) as { filePath?: string };
      if (meta.filePath) {
        const resolved = path.resolve(meta.filePath);
        if (resolved.startsWith(`${AVATARS_ROOT}${path.sep}`)) {
          await fs.unlink(resolved).catch(() => {});
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  await pool.query("DELETE FROM server_settings WHERE setting_key = ?", [
    `mailbox_avatar:${auth.mailbox.id}`,
  ]);

  publishDomainEvent(auth.mailbox.domain_id, {
    type: "profile_updated",
    app_key: "mail",
    data: { email: auth.mailbox.email, updatedAt: Date.now() },
  });

  return ok({ deleted: true });
}
