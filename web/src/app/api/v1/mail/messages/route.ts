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
    `SELECT id, folder_id, imap_uid, message_id_header, in_reply_to, thread_id,
            from_addr, subject, snippet, size_bytes, is_read, is_starred, received_at
     FROM messages
     WHERE mailbox_id = ? AND folder_id = ? ${cursorSql}
     ORDER BY imap_uid DESC
     LIMIT ?`,
    args
  );

  const nextCursor =
    rows.length === limit ? Number(rows[rows.length - 1].imap_uid) : null;

  return ok({
    messages: rows,
    next_cursor: nextCursor,
  });
}
