import type mysql from "mysql2/promise";
import { ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export interface RecipientSuggestion {
  email: string;
  name: string;
  source: "recent" | "team" | "contact";
}

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const pool = getPool();
  const seen = new Map<string, RecipientSuggestion>();
  const myEmail = auth.mailbox.email.toLowerCase();

  const add = (emailRaw: unknown, nameRaw: unknown, source: RecipientSuggestion["source"]) => {
    const email = String(emailRaw ?? "").trim().toLowerCase();
    if (!email || !email.includes("@") || email === myEmail) return;
    if (!seen.has(email)) {
      seen.set(email, {
        email,
        name: String(nameRaw ?? "").trim(),
        source,
      });
    }
  };

  // 1. Recent recipients from mail_queue (sent by this mailbox)
  const [recentSent] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT mq.recipient
     FROM mail_queue mq
     JOIN messages m ON m.id = mq.message_id
     WHERE m.mailbox_id = ?
     ORDER BY m.received_at DESC
     LIMIT 40`,
    [auth.mailbox.id]
  );
  for (const r of recentSent) {
    add(r.recipient, "", "recent");
  }

  // 2. Recent senders from INBOX
  const [recentSenders] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT from_addr
     FROM messages
     WHERE mailbox_id = ?
     ORDER BY received_at DESC
     LIMIT 30`,
    [auth.mailbox.id]
  );
  for (const r of recentSenders) {
    add(r.from_addr, "", "recent");
  }

  // 3. Organization team mailboxes in the same domain
  const [teamRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT email, display_name
     FROM mailboxes
     WHERE domain_id = ? AND status = 'active'
     ORDER BY display_name ASC`,
    [auth.mailbox.domain_id]
  );
  for (const r of teamRows) {
    const email = String(r.email ?? "").trim().toLowerCase();
    const existing = seen.get(email);
    if (existing && !existing.name && r.display_name) {
      existing.name = String(r.display_name).trim();
    } else {
      add(email, r.display_name, "team");
    }
  }

  // 4. Workspace contacts (if table exists)
  try {
    const [contactRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT email, display_name
       FROM workspace_contacts
       WHERE domain_id = ? AND email != ''
       LIMIT 50`,
      [auth.mailbox.domain_id]
    );
    for (const r of contactRows) {
      add(r.email, r.display_name, "contact");
    }
  } catch {
    // Ignore if workspace_contacts is not initialized
  }

  return ok({
    suggestions: Array.from(seen.values()).slice(0, 40),
  });
}
