import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

const ATTACHMENTS_ROOT = path.resolve(
  process.env.ATTACHMENTS_DIR ?? path.join(process.cwd(), "data", "attachments")
);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const inlineRequested = new URL(req.url).searchParams.get("inline") === "1";
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT filename, content_type, storage_path FROM message_attachments WHERE id = ? AND mailbox_id = ? LIMIT 1",
    [id, auth.mailbox.id]
  );

  const att = rows[0];
  if (!att) {
    return fail("NOT_FOUND", "Attachment not found.", 404);
  }

  const resolved = path.resolve(String(att.storage_path));
  if (!resolved.startsWith(`${ATTACHMENTS_ROOT}${path.sep}`)) {
    return fail("FORBIDDEN", "Invalid attachment storage path.", 403);
  }

  try {
    const data = await fs.readFile(resolved);
    const safeName = String(att.filename).replace(/["\r\n]/g, "_");
    const contentType = String(att.content_type || "application/octet-stream").toLowerCase();
    const safeInline =
      inlineRequested &&
      ((contentType.startsWith("image/") && contentType !== "image/svg+xml") ||
        contentType === "application/pdf" ||
        contentType.startsWith("video/") ||
        contentType.startsWith("audio/") ||
        contentType === "text/plain" ||
        contentType === "text/csv" ||
        contentType === "application/json");
    const disposition = safeInline ? "inline" : "attachment";
    return new Response(data, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `${disposition}; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return fail("NOT_FOUND", "Attachment blob missing from storage.", 404);
  }
}
