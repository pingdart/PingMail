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

function parseEmlBody(raw: string): {
  text_body: string;
  html_body: string;
  to_addrs: string;
  cc_addrs: string;
} {
  const sepIdx = raw.search(/\r?\n\r?\n/);
  if (sepIdx === -1) return { text_body: raw, html_body: "", to_addrs: "", cc_addrs: "" };
  const headers = raw.slice(0, sepIdx);
  const body = raw.slice(sepIdx).replace(/^\r?\n\r?\n/, "");
  const toMatch = headers.match(/^To:\s*(.+)$/im);
  const ccMatch = headers.match(/^Cc:\s*(.+)$/im);
  const to_addrs = toMatch ? toMatch[1].trim() : "";
  const cc_addrs = ccMatch ? ccMatch[1].trim() : "";
  if (/content-type:\s*text\/html/i.test(headers)) {
    return { text_body: "", html_body: body, to_addrs, cc_addrs };
  }
  return { text_body: body, html_body: "", to_addrs, cc_addrs };
}

function normalizeSubject(subject: string): string {
  return subject.replace(/^((re|fwd|fw)\s*:\s*)+/i, "").trim().toLowerCase();
}

async function hydrateMessageContent(
  pool: ReturnType<typeof getPool>,
  msg: mysql.RowDataPacket
): Promise<{
  id: string;
  folder_id: string;
  folder_name: string;
  from_addr: string;
  to_addrs: string;
  cc_addrs: string;
  subject: string;
  snippet: string;
  text_body: string;
  html_body: string;
  received_at: string;
  is_read: boolean;
}> {
  let textBody = String(msg.snippet ?? "");
  let htmlBody = "";
  let toAddrs = "";
  let ccAddrs = "";
  const blobPath = msg.blob_path ? path.resolve(String(msg.blob_path)) : "";
  if (blobPath && blobPath.startsWith(`${MAIL_DATA_ROOT}${path.sep}`)) {
    try {
      const raw = await fs.readFile(blobPath, "utf8");
      const parsed = parseEmlBody(raw);
      if (parsed.text_body || parsed.html_body) {
        textBody = parsed.text_body;
        htmlBody = parsed.html_body;
      }
      toAddrs = parsed.to_addrs;
      ccAddrs = parsed.cc_addrs;
    } catch {
      // Fall back to snippet when .eml file is not on local disk.
    }
  }

  if (!toAddrs && msg.trace_id) {
    const [qRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT recipient FROM mail_queue WHERE trace_id = ? OR message_id = ?",
      [msg.trace_id, msg.id]
    );
    const list = Array.from(
      new Set(qRows.map((q) => String(q.recipient ?? "").trim()).filter(Boolean))
    );
    toAddrs = list.join(", ");
  }

  return {
    id: String(msg.id),
    folder_id: String(msg.folder_id),
    folder_name: String(msg.folder_name ?? ""),
    from_addr: String(msg.from_addr ?? ""),
    to_addrs: toAddrs,
    cc_addrs: ccAddrs,
    subject: String(msg.subject ?? ""),
    snippet: String(msg.snippet ?? ""),
    text_body: textBody,
    html_body: htmlBody,
    received_at: String(msg.received_at ?? ""),
    is_read: Boolean(msg.is_read),
  };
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

  const hydrated = await hydrateMessageContent(pool, message);

  // Build chronological conversation thread across non-Trash folders
  const baseSubject = normalizeSubject(String(message.subject ?? ""));
  const [candidateRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.folder_id, m.imap_uid, m.message_id_header, m.in_reply_to, m.thread_id,
            m.trace_id, m.from_addr, m.subject, m.snippet, m.blob_path, m.is_read, m.received_at,
            f.name AS folder_name
     FROM messages m
     JOIN mail_folders f ON f.id = m.folder_id
     WHERE m.mailbox_id = ? AND f.name != 'Trash'
     ORDER BY m.received_at ASC, m.imap_uid ASC
     LIMIT 200`,
    [auth.mailbox.id]
  );

  const threadRows = candidateRows.filter((row) => {
    if (String(row.id) === String(message.id)) return true;
    if (message.thread_id && row.thread_id && String(row.thread_id) === String(message.thread_id)) {
      return true;
    }
    if (
      (message.in_reply_to &&
        (String(row.id) === String(message.in_reply_to) ||
          String(row.message_id_header ?? "") === String(message.in_reply_to))) ||
      (row.in_reply_to &&
        (String(row.in_reply_to) === String(message.id) ||
          String(row.in_reply_to) === String(message.message_id_header ?? "")))
    ) {
      return true;
    }
    if (baseSubject && normalizeSubject(String(row.subject ?? "")) === baseSubject) {
      return true;
    }
    return false;
  });

  const threadSlice = threadRows.slice(-50);
  const threadMessages = await Promise.all(
    threadSlice.map((row) => hydrateMessageContent(pool, row))
  );

  // Include attachments from any message in the thread if the selected message has none or to show all thread files
  let allAttachments = attachments;
  if (threadSlice.length > 1) {
    const tIds = threadSlice.map((r) => String(r.id));
    const placeholders = tIds.map(() => "?").join(", ");
    const [tAtts] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, filename, content_type, size_bytes FROM message_attachments WHERE message_id IN (${placeholders}) AND mailbox_id = ?`,
      [...tIds, auth.mailbox.id]
    );
    if (tAtts.length > 0) {
      allAttachments = tAtts;
    }
  }

  return ok({
    message: {
      ...message,
      text_body: hydrated.text_body,
      html_body: hydrated.html_body,
      to_addrs: hydrated.to_addrs,
      cc_addrs: hydrated.cc_addrs,
    },
    attachments: allAttachments,
    thread_messages: threadMessages,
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
