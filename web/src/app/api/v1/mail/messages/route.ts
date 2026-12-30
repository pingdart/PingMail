import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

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

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, folder_id, imap_uid, message_id_header, in_reply_to, thread_id, trace_id,
            from_addr, subject, snippet, size_bytes, is_read, is_starred, received_at
     FROM messages
     WHERE mailbox_id = ? AND folder_id = ? ${cursorSql}
     ORDER BY imap_uid DESC
     LIMIT ?`,
    args
  );

  const traceIds = Array.from(
    new Set(rows.map((r) => String(r.trace_id ?? "")).filter(Boolean))
  );
  const rcptMap = new Map<string, string[]>();
  if (traceIds.length > 0) {
    const placeholders = traceIds.map(() => "?").join(", ");
    const [qRows] = await getPool().query<mysql.RowDataPacket[]>(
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

  const enriched = rows.map((r) => ({
    ...r,
    to_addrs: (rcptMap.get(String(r.trace_id ?? "")) ?? []).join(", "),
  }));

  const nextCursor =
    rows.length === limit ? Number(rows[rows.length - 1].imap_uid) : null;

  return ok({
    messages: enriched,
    next_cursor: nextCursor,
  });
}
