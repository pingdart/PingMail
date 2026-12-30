import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

const MAIL_DATA_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);

function parseEmlBody(raw: string): { text_body: string; html_body: string } {
  const sepIdx = raw.search(/\r?\n\r?\n/);
  if (sepIdx === -1) return { text_body: raw, html_body: "" };
  const headers = raw.slice(0, sepIdx);
  const body = raw.slice(sepIdx).replace(/^\r?\n\r?\n/, "");
  if (/content-type:\s*text\/html/i.test(headers)) {
    return { text_body: "", html_body: body };
  }
  return { text_body: body, html_body: "" };
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const pool = getPool();

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.folder_id, m.original_folder_id, m.imap_uid, m.message_id_header,
            m.in_reply_to, m.thread_id, m.trace_id, m.from_addr, m.subject, m.snippet,
            m.blob_path, m.size_bytes, m.is_read, m.is_starred, m.received_at, f.name AS folder_name
     FROM messages m
     JOIN mail_folders f ON f.id = m.folder_id
     WHERE m.id = ? AND m.mailbox_id = ?
     LIMIT 1`,
    [id, auth.mailbox.id]
  );

  const message = rows[0];
  if (!message) {
    return fail("NOT_FOUND", "Message not found.", 404);
  }

  const [attachments] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id, filename, content_type, size_bytes FROM message_attachments WHERE message_id = ? AND mailbox_id = ?",
    [id, auth.mailbox.id]
  );

  let textBody = String(message.snippet ?? "");
  let htmlBody = "";
  const blobPath = message.blob_path ? path.resolve(String(message.blob_path)) : "";
  if (blobPath && blobPath.startsWith(`${MAIL_DATA_ROOT}${path.sep}`)) {
    try {
      const raw = await fs.readFile(blobPath, "utf8");
      const parsed = parseEmlBody(raw);
      if (parsed.text_body || parsed.html_body) {
        textBody = parsed.text_body;
        htmlBody = parsed.html_body;
      }
    } catch {
      // Fall back to snippet when .eml file is not on local disk.
    }
  }

  return ok({
    message: {
      ...message,
      text_body: textBody,
      html_body: htmlBody,
    },
    attachments,
  });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }

  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const pool = getPool();

  const [[msg]] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.folder_id, f.name AS folder_name
     FROM messages m
     JOIN mail_folders f ON f.id = m.folder_id
     WHERE m.id = ? AND m.mailbox_id = ?
     LIMIT 1`,
    [id, auth.mailbox.id]
  );

  if (!msg) {
    return fail("NOT_FOUND", "Message not found.", 404);
  }

  if (String(msg.folder_name) === "Trash") {
    await pool.query("DELETE FROM messages WHERE id = ? AND mailbox_id = ?", [
      id,
      auth.mailbox.id,
    ]);
    return ok({ deleted: true, permanent: true });
  }

  const [[trashFolder]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id FROM mail_folders WHERE mailbox_id = ? AND name = 'Trash' LIMIT 1",
    [auth.mailbox.id]
  );
  if (!trashFolder) {
    return fail("TRASH_MISSING", "Trash folder not found.", 500);
  }

  await pool.query(
    "UPDATE messages SET original_folder_id = folder_id, folder_id = ? WHERE id = ? AND mailbox_id = ?",
    [trashFolder.id, id, auth.mailbox.id]
  );

  return ok({ deleted: true, permanent: false, moved_to: "Trash" });
}
