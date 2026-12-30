import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  let body: { target_folder_id?: string; restore?: boolean } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[msg]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, folder_id, original_folder_id FROM messages WHERE id = ? AND mailbox_id = ? LIMIT 1 FOR UPDATE",
      [id, auth.mailbox.id]
    );
    if (!msg) {
      await conn.rollback();
      return fail("NOT_FOUND", "Message not found.", 404);
    }

    const targetFolderId = body.restore
      ? String(msg.original_folder_id ?? msg.folder_id)
      : body.target_folder_id ?? "";

    const [[folder]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, uid_next FROM mail_folders WHERE id = ? AND mailbox_id = ? LIMIT 1 FOR UPDATE",
      [targetFolderId, auth.mailbox.id]
    );
    if (!folder) {
      await conn.rollback();
      return fail("NOT_FOUND", "Target folder not found.", 404);
    }

    const nextUid = Number(folder.uid_next);
    await conn.query("UPDATE mail_folders SET uid_next = uid_next + 1, sync_cursor = sync_cursor + 1 WHERE id = ?", [
      folder.id,
    ]);
    await conn.query(
      "UPDATE messages SET folder_id = ?, imap_uid = ?, original_folder_id = NULL WHERE id = ?",
      [folder.id, nextUid, id]
    );

    await conn.commit();
    return ok({ id, folder_id: folder.id, imap_uid: nextUid });
  } catch (err) {
    await conn.rollback().catch(() => {});
    const message = err instanceof Error ? err.message : "Move failed";
    return fail("MOVE_FAILED", message, 500);
  } finally {
    conn.release();
  }
}
