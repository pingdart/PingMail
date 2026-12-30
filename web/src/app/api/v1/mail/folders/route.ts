import type mysql from "mysql2/promise";
import { ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT f.id, f.name, f.uid_validity, f.uid_next, f.sync_cursor,
            COUNT(m.id) AS total_count,
            SUM(CASE WHEN m.is_read = FALSE THEN 1 ELSE 0 END) AS unread_count
     FROM mail_folders f
     LEFT JOIN messages m ON m.folder_id = f.id
     WHERE f.mailbox_id = ?
     GROUP BY f.id, f.name, f.uid_validity, f.uid_next, f.sync_cursor
     ORDER BY CASE f.name
       WHEN 'INBOX' THEN 1
       WHEN 'Sent' THEN 2
       WHEN 'Drafts' THEN 3
       WHEN 'Archive' THEN 4
       WHEN 'Spam' THEN 5
       WHEN 'Trash' THEN 6
       ELSE 7
     END, f.name ASC`,
    [auth.mailbox.id]
  );

  return ok({
    mailbox: auth.mailbox,
    folders: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      uid_validity: Number(r.uid_validity),
      uid_next: Number(r.uid_next),
      sync_cursor: Number(r.sync_cursor ?? 0),
      total_count: Number(r.total_count ?? 0),
      unread_count: Number(r.unread_count ?? 0),
    })),
  });
}
