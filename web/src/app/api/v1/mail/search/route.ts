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

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, folder_id, imap_uid, from_addr, subject, snippet, is_read, is_starred, received_at
     FROM messages
     WHERE ${where.join(" AND ")}
     ORDER BY received_at DESC
     LIMIT ? OFFSET ?`,
    [...args, limit, offset]
  );

  const displayNameMap = new Map<string, string>();
  const [mbRows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT LOWER(email) AS email, display_name FROM mailboxes WHERE domain_id = ?",
    [auth.mailbox.domain_id]
  );
  for (const mb of mbRows) {
    const emailKey = String(mb.email ?? "").trim();
    const dn = String(mb.display_name ?? "").trim();
    if (emailKey && dn) displayNameMap.set(emailKey, dn);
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

  const enriched = rows.map((r) => ({
    ...r,
    from_display_name:
      displayNameMap.get(String(r.from_addr ?? "").trim().toLowerCase()) ?? "",
  }));

  return ok({ messages: enriched, limit, offset });
}
