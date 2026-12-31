import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

const MAIL_DATA_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);

async function readEmlAddressHeaders(blobPath: string): Promise<{ to: string; cc: string } | null> {
  if (!blobPath) return null;
  const resolved = path.resolve(blobPath);
  if (!resolved.startsWith(`${MAIL_DATA_ROOT}${path.sep}`)) return null;
  try {
    const fh = await fs.open(resolved, "r");
    try {
      const buf = Buffer.alloc(2048);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const raw = buf.subarray(0, bytesRead).toString("utf8");
      const headerBlock = raw.split(/\r?\n\r?\n/, 1)[0] ?? "";
      const to = headerBlock.match(/^To:\s*(.+)$/im)?.[1]?.trim() ?? "";
      const cc = headerBlock.match(/^Cc:\s*(.+)$/im)?.[1]?.trim() ?? "";
      return { to, cc };
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const folderId = url.searchParams.get("folder_id");
  const cursorUid = Number(url.searchParams.get("cursor_uid") ?? "0");
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") ?? "30")));

  if (!folderId) {
    return fail("VALIDATION_ERROR", "folder_id is required.", 400);
  }

  const args: unknown[] = [auth.mailbox.id, folderId];
  let cursorSql = "";
  if (cursorUid > 0) {
    cursorSql = "AND imap_uid < ?";
    args.push(cursorUid);
  }
  args.push(limit);

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, folder_id, imap_uid, message_id_header, in_reply_to, thread_id, trace_id,
            from_addr, subject, snippet, blob_path, size_bytes, is_read, is_starred, received_at
     FROM messages
     WHERE mailbox_id = ? AND folder_id = ? ${cursorSql}
     ORDER BY imap_uid DESC
     LIMIT ?`,
    args
  );

  const messageIds = rows.map((r) => String(r.id)).filter(Boolean);
  const traceIds = Array.from(
    new Set(rows.map((r) => String(r.trace_id ?? "")).filter(Boolean))
  );

  const rcptMap = new Map<string, string[]>();
  if (traceIds.length > 0) {
    const placeholders = traceIds.map(() => "?").join(", ");
    const [qRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT trace_id, recipient FROM mail_queue WHERE trace_id IN (${placeholders})`,
      traceIds
    );
    for (const q of qRows) {
      const tid = String(q.trace_id ?? "");
      const rec = String(q.recipient ?? "").trim();
      if (!tid || !rec) continue;
      const list = rcptMap.get(tid) ?? [];
      if (!list.includes(rec)) list.push(rec);
      rcptMap.set(tid, list);
    }
  }

  const attachCountMap = new Map<string, number>();
  if (messageIds.length > 0) {
    const placeholders = messageIds.map(() => "?").join(", ");
    const [aRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT message_id, COUNT(*) AS cnt FROM message_attachments WHERE message_id IN (${placeholders}) GROUP BY message_id`,
      messageIds
    );
    for (const a of aRows) {
      attachCountMap.set(String(a.message_id), Number(a.cnt ?? 0));
    }
  }

  const [avatarSettingRows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT setting_key, setting_value FROM server_settings WHERE setting_key LIKE 'mailbox_avatar:%'"
  );
  const mailboxAvatarMap = new Map<string, number>();
  for (const s of avatarSettingRows) {
    const key = String(s.setting_key ?? "");
    const mbId = key.replace(/^mailbox_avatar:/, "");
    try {
      const meta = JSON.parse(String(s.setting_value ?? "{}")) as { updatedAt?: number };
      if (mbId && meta.updatedAt) mailboxAvatarMap.set(mbId, Number(meta.updatedAt));
    } catch {
      // ignore invalid JSON
    }
  }
  const emailAvatarVersionMap = new Map<string, number>();
  const displayNameMap = new Map<string, string>();

  const [mbRows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id, LOWER(email) AS email, display_name FROM mailboxes WHERE domain_id = ?",
    [auth.mailbox.domain_id]
  );
  for (const mb of mbRows) {
    const emailKey = String(mb.email ?? "").trim();
    const dn = String(mb.display_name ?? "").trim();
    if (emailKey && dn) displayNameMap.set(emailKey, dn);
    const ts = mailboxAvatarMap.get(String(mb.id));
    if (ts && emailKey) emailAvatarVersionMap.set(emailKey, ts);
  }

  try {
    const [contactRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT LOWER(email) AS email, name FROM contacts WHERE mailbox_id = ?",
      [auth.mailbox.id]
    );
    for (const c of contactRows) {
      const emailKey = String(c.email ?? "").trim();
      const name = String(c.name ?? "").trim();
      if (emailKey && name && !displayNameMap.has(emailKey)) {
        displayNameMap.set(emailKey, name);
      }
    }
  } catch {
    // Ignore optional contacts lookup failure
  }

  const enriched = await Promise.all(
    rows.map(async (r) => {
      const emlHeaders = await readEmlAddressHeaders(String(r.blob_path ?? ""));
      const queueList = (rcptMap.get(String(r.trace_id ?? "")) ?? []).join(", ");
      const toAddrs = emlHeaders?.to || queueList;
      const ccAddrs = emlHeaders?.cc || "";
      const fromLower = String(r.from_addr ?? "").trim().toLowerCase();
      const firstToLower = (toAddrs.split(",")[0] ?? "").trim().toLowerCase();
      return {
        ...r,
        to_addrs: toAddrs,
        cc_addrs: ccAddrs,
        from_display_name: displayNameMap.get(fromLower) ?? "",
        to_display_name: displayNameMap.get(firstToLower) ?? "",
        attachment_count: attachCountMap.get(String(r.id)) ?? 0,
        avatar_v: emailAvatarVersionMap.get(fromLower) ?? 0,
      };
    })
  );

  const nextCursor =
    rows.length === limit ? Number(rows[rows.length - 1].imap_uid) : null;

  return ok({
    messages: enriched,
    next_cursor: nextCursor,
  });
}
