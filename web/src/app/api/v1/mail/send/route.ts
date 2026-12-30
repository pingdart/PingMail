import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: {
    to?: string[];
    cc?: string[];
    bcc?: string[];
    subject?: string;
    text_body?: string;
    html_body?: string;
    in_reply_to?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const recipients = [
    ...(Array.isArray(body.to) ? body.to : []),
    ...(Array.isArray(body.cc) ? body.cc : []),
    ...(Array.isArray(body.bcc) ? body.bcc : []),
  ]
    .map((r) => String(r).trim().toLowerCase())
    .filter((r) => r.includes("@"));

  if (recipients.length === 0) {
    return fail("VALIDATION_ERROR", "At least one valid recipient is required.", 400);
  }
  if (recipients.length > 50) {
    return fail("VALIDATION_ERROR", "Maximum 50 recipients per message.", 400);
  }

  const subject = String(body.subject ?? "").slice(0, 998);
  const textBody = String(body.text_body ?? "");
  const htmlBody = String(body.html_body ?? "");
  const approxBytes = Buffer.byteLength(subject + textBody + htmlBody, "utf8");
  if (approxBytes > MAX_MESSAGE_BYTES) {
    return fail("MESSAGE_TOO_LARGE", "Message exceeds 25 MB limit.", 413);
  }

  const idempotencyKey = req.headers.get("idempotency-key")?.trim();
  const messageId = idempotencyKey
    ? crypto.createHash("sha256").update(`${auth.mailbox.id}:${idempotencyKey}`).digest("hex").slice(0, 36)
    : crypto.randomUUID();
  const traceId = `tr-${crypto.randomUUID().slice(0, 12)}`;
  const domain = auth.mailbox.email.split("@")[1];
  const rfcMessageId = `<${messageId}@${domain}>`;

  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[sentFolder]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, uid_next FROM mail_folders WHERE mailbox_id = ? AND name = 'Sent' LIMIT 1 FOR UPDATE",
      [auth.mailbox.id]
    );
    if (!sentFolder) {
      await conn.rollback();
      return fail("SENT_FOLDER_MISSING", "Sent folder not initialized.", 500);
    }

    const nextUid = Number(sentFolder.uid_next);
    await conn.query(
      "UPDATE mail_folders SET uid_next = uid_next + 1, sync_cursor = sync_cursor + 1 WHERE id = ?",
      [sentFolder.id]
    );

    await conn.query(
      `INSERT IGNORE INTO messages
       (id, mailbox_id, folder_id, imap_uid, message_id_header, in_reply_to, trace_id, from_addr, subject, snippet, blob_path, size_bytes, is_read)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        messageId,
        auth.mailbox.id,
        sentFolder.id,
        nextUid,
        rfcMessageId,
        body.in_reply_to ?? null,
        traceId,
        auth.mailbox.email,
        subject,
        textBody.slice(0, 200),
        `/data/mail/${auth.mailbox.id}/${messageId}.eml`,
        approxBytes,
      ]
    );

    for (const rcpt of recipients) {
      await conn.query(
        `INSERT IGNORE INTO mail_queue (id, message_id, recipient, trace_id, status)
         VALUES (?, ?, ?, ?, 'pending')`,
        [crypto.randomUUID(), messageId, rcpt, traceId]
      );
    }

    await conn.commit();
    return ok({ message_id: messageId, trace_id: traceId, queued_recipients: recipients.length }, 202);
  } catch (err) {
    await conn.rollback().catch(() => {});
    const message = err instanceof Error ? err.message : "Failed to queue message";
    return fail("SEND_FAILED", message, 500);
  } finally {
    conn.release();
  }
}
