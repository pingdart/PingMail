import type mysql from "mysql2/promise";
import { ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function GET(req: Request) {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const folderId = url.searchParams.get("folder_id");
  const fromDate = url.searchParams.get("from_date");
  const toDate = url.searchParams.get("to_date");
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") ?? "30")));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? "0"));

  const where: string[] = ["mailbox_id = ?"];
  const args: unknown[] = [auth.mailbox.id];

  if (q) {
    where.push("(from_addr LIKE ? OR subject LIKE ? OR snippet LIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, like);
  }
  if (folderId) {
    where.push("folder_id = ?");
    args.push(folderId);
  }
  if (fromDate) {
    where.push("received_at >= ?");
    args.push(new Date(fromDate));
  }
  if (toDate) {
    where.push("received_at <= ?");
    args.push(new Date(toDate));
  }

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, folder_id, imap_uid, from_addr, subject, snippet, is_read, is_starred, received_at
     FROM messages
     WHERE ${where.join(" AND ")}
     ORDER BY received_at DESC
     LIMIT ? OFFSET ?`,
    [...args, limit, offset]
  );

  return ok({ messages: rows, limit, offset });
}
