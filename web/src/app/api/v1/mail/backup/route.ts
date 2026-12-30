import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

const MAIL_BLOB_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);

async function readMessageText(blobPath: string, fallbackSnippet: string): Promise<string> {
  if (!blobPath) return fallbackSnippet;
  try {
    const resolved = path.resolve(blobPath);
    if (resolved.startsWith(MAIL_BLOB_ROOT)) {
      return await fs.readFile(resolved, "utf8");
    }
  } catch {
    // Fallback to snippet if blob file not on local disk
  }
  return fallbackSnippet;
}

export async function GET(req: Request) {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;
  const { mailbox } = auth;

  const url = new URL(req.url);
  const format = url.searchParams.get("format") === "mbox" ? "mbox" : "json";

  const [folders] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, name FROM mail_folders WHERE mailbox_id = ?",
    [mailbox.id]
  );
  const folderNameMap = new Map<string, string>();
  for (const f of folders) folderNameMap.set(String(f.id), String(f.name));

  const [messages] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, folder_id, message_id_header, from_addr, subject, snippet, blob_path, size_bytes, is_read, is_starred, received_at
     FROM messages
     WHERE mailbox_id = ?
     ORDER BY received_at DESC
     LIMIT 2000`,
    [mailbox.id]
  );

  if (format === "mbox") {
    const chunks: string[] = [];
    for (const m of messages) {
      const dateStr = new Date(String(m.received_at || Date.now())).toUTCString();
      const rawBody = await readMessageText(String(m.blob_path ?? ""), String(m.snippet ?? ""));
      chunks.push(
        [
          `From ${String(m.from_addr || "unknown@pingmail")} ${dateStr}`,
          `Message-ID: ${String(m.message_id_header || `<${m.id}@pingmail>`)}`,
          `From: ${String(m.from_addr || "")}`,
          `Subject: ${String(m.subject || "")}`,
          `Date: ${dateStr}`,
          "",
          rawBody,
          "",
        ].join("\r\n")
      );
    }
    return new Response(chunks.join("\r\n"), {
      headers: {
        "Content-Type": "application/mbox; charset=utf-8",
        "Content-Disposition": `attachment; filename="pingmail-${mailbox.email.replace(/[^a-z0-9@._-]/gi, "_")}.mbox"`,
      },
    });
  }

  const [contacts] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, name, email, notes FROM contacts WHERE mailbox_id = ?",
    [mailbox.id]
  );
  const [prefs] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT signature_html, default_reply_mode, block_remote_images, theme FROM mailbox_preferences WHERE mailbox_id = ? LIMIT 1",
    [mailbox.id]
  );

  const exportMessages = await Promise.all(
    messages.map(async (m) => ({
      id: String(m.id),
      folder: folderNameMap.get(String(m.folder_id)) ?? "INBOX",
      message_id_header: String(m.message_id_header),
      from_addr: String(m.from_addr),
      subject: String(m.subject),
      snippet: String(m.snippet),
      body: await readMessageText(String(m.blob_path ?? ""), String(m.snippet ?? "")),
      is_read: Boolean(m.is_read),
      is_starred: Boolean(m.is_starred),
      received_at: String(m.received_at),
    }))
  );

  const payload = {
    backup_version: 1,
    exported_at: new Date().toISOString(),
    mailbox: { email: mailbox.email, display_name: mailbox.display_name },
    folders: folders.map((f) => ({ id: String(f.id), name: String(f.name) })),
    messages: exportMessages,
    contacts,
    preferences: prefs[0] ?? null,
  };

  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="pingmail-backup-${mailbox.email.replace(/[^a-z0-9@._-]/gi, "_")}.json"`,
    },
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;
  const { mailbox } = auth;

  let rawText = "";
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData();
    const f = fd.get("file");
    if (!(f instanceof File)) {
      return fail("VALIDATION_ERROR", "Backup file is required.", 400);
    }
    rawText = await f.text();
  } else {
    const body = (await req.json().catch(() => null)) as { content?: string } | null;
    rawText = body?.content ?? "";
  }

  if (!rawText.trim()) {
    return fail("VALIDATION_ERROR", "Backup content is empty.", 400);
  }

  let parsed: {
    backup_version?: number;
    messages?: {
      folder?: string;
      message_id_header?: string;
      from_addr?: string;
      subject?: string;
      snippet?: string;
      body?: string;
      is_read?: boolean;
      is_starred?: boolean;
    }[];
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return fail("INVALID_BACKUP", "Invalid JSON backup format.", 400);
  }

  if (!Array.isArray(parsed.messages)) {
    return fail("INVALID_BACKUP", "Backup does not contain a valid messages array.", 400);
  }

  const [folderRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, name, uid_next FROM mail_folders WHERE mailbox_id = ?",
    [mailbox.id]
  );
  const folderByName = new Map<string, { id: string; uid_next: number }>();
  for (const f of folderRows) {
    folderByName.set(String(f.name).toUpperCase(), {
      id: String(f.id),
      uid_next: Number(f.uid_next ?? 1),
    });
  }
  const inbox = folderByName.get("INBOX") ?? folderByName.values().next().value;
  if (!inbox) {
    return fail("FOLDER_MISSING", "No mail folders found for this mailbox.", 400);
  }

  let restored = 0;
  let skipped = 0;

  for (const m of parsed.messages) {
    const msgHeader =
      typeof m.message_id_header === "string" && m.message_id_header.trim()
        ? m.message_id_header.trim()
        : `<restored-${crypto.randomUUID()}@pingmail>`;

    const [dup] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM messages WHERE mailbox_id = ? AND message_id_header = ? LIMIT 1",
      [mailbox.id, msgHeader]
    );
    if (dup.length > 0) {
      skipped++;
      continue;
    }

    const targetFolder =
      (m.folder ? folderByName.get(String(m.folder).toUpperCase()) : null) ?? inbox;
    const msgId = crypto.randomUUID();
    const uid = targetFolder.uid_next++;
    const bodyText = String(m.body ?? m.snippet ?? "");
    const blobDir = path.join(MAIL_BLOB_ROOT, mailbox.id);
    await fs.mkdir(blobDir, { recursive: true });
    const blobPath = path.join(blobDir, `${msgId}.eml`);
    await fs.writeFile(blobPath, bodyText, "utf8");

    await getPool().query(
      `INSERT INTO messages
        (id, mailbox_id, folder_id, imap_uid, message_id_header, trace_id, from_addr, subject, snippet, blob_path, size_bytes, is_read, is_starred)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        msgId,
        mailbox.id,
        targetFolder.id,
        uid,
        msgHeader,
        crypto.randomUUID(),
        String(m.from_addr ?? "unknown@pingmail"),
        String(m.subject ?? "(No subject)"),
        bodyText.slice(0, 240),
        blobPath,
        Buffer.byteLength(bodyText, "utf8"),
        Boolean(m.is_read),
        Boolean(m.is_starred),
      ]
    );
    await getPool().query("UPDATE mail_folders SET uid_next = ? WHERE id = ?", [
      targetFolder.uid_next,
      targetFolder.id,
    ]);
    restored++;
  }

  return ok({ restored, skipped });
}
