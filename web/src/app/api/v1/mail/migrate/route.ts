import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { ensureSessionMetadataColumns, requireMailbox } from "@/lib/mailbox-auth";
import { isPublicIp } from "@/lib/ssrf";

const MAIL_BLOB_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);

const MIGRATION_PROVIDERS = [
  { key: "google", name: "Google Workspace / Gmail", host: "imap.gmail.com", port: 993, tls: true, note: "Requires a Google App Password or IMAP enabled" },
  { key: "outlook", name: "Microsoft 365 / Outlook", host: "outlook.office365.com", port: 993, tls: true, note: "Standard IMAP over SSL/TLS" },
  { key: "godaddy", name: "GoDaddy Workspace / Titan", host: "imap.secureserver.net", port: 993, tls: true, note: "For Titan use imap.titan.email" },
  { key: "titan", name: "Titan Email", host: "imap.titan.email", port: 993, tls: true, note: "GoDaddy / Hostinger Titan Mail" },
  { key: "zoho", name: "Zoho Mail", host: "imap.zoho.com", port: 993, tls: true, note: "Requires Zoho App-Specific Password" },
  { key: "yahoo", name: "Yahoo Mail", host: "imap.mail.yahoo.com", port: 993, tls: true, note: "Requires Yahoo App Password" },
  { key: "custom", name: "Custom IMAP Server", host: "", port: 993, tls: true, note: "Any standard RFC 3501 IMAP4rev1 server" },
];

interface ParsedEmail {
  from: string;
  subject: string;
  messageId: string;
  raw: string;
  bodySnippet: string;
}

function parseRfc5322Message(raw: string): ParsedEmail {
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerBlock = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const bodyBlock = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, "") : "";

  let from = "migrated@external";
  let subject = "(Migrated Message)";
  let messageId = `<migrated-${crypto.randomUUID()}@pingmail>`;

  for (const line of headerBlock.split(/\r?\n/)) {
    if (/^From:\s*/i.test(line)) from = line.replace(/^From:\s*/i, "").trim();
    else if (/^Subject:\s*/i.test(line)) subject = line.replace(/^Subject:\s*/i, "").trim();
    else if (/^Message-ID:\s*/i.test(line)) messageId = line.replace(/^Message-ID:\s*/i, "").trim();
  }

  return {
    from,
    subject,
    messageId,
    raw,
    bodySnippet: bodyBlock.replace(/\s+/g, " ").trim().slice(0, 240),
  };
}

function splitMboxOrEml(content: string): ParsedEmail[] {
  const trimmed = content.trim();
  if (!trimmed) return [];
  if (/^From\s+\S+/m.test(trimmed)) {
    const parts = trimmed.split(/\r?\n(?=From\s+\S+)/);
    return parts.map((p) => parseRfc5322Message(p.replace(/^From\s+[^\r\n]+\r?\n/, "")));
  }
  return [parseRfc5322Message(trimmed)];
}

async function assertPublicImapHost(host: string): Promise<void> {
  if (net.isIP(host)) {
    if (!isPublicIp(host)) throw new Error("Private or loopback IMAP IP is blocked.");
    return;
  }
  const addrs = await dns.lookup(host, { all: true });
  if (addrs.length === 0 || addrs.some((a) => !isPublicIp(a.address))) {
    throw new Error("IMAP hostname resolves to a private or reserved IP address.");
  }
}

async function testImapConnection(
  host: string,
  port: number,
  useTls: boolean,
  username: string,
  password: string
): Promise<{ ok: boolean; banner: string; inboxCount: number | null; error?: string }> {
  await assertPublicImapHost(host);

  return new Promise((resolve) => {
    let settled = false;
    const done = (res: { ok: boolean; banner: string; inboxCount: number | null; error?: string }) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const socket = useTls
      ? tls.connect({ host, port, servername: host, timeout: 8000 })
      : net.connect({ host, port, timeout: 8000 });

    let buffer = "";
    let step: "greeting" | "login" | "select" = "greeting";
    let banner = "";

    socket.on("timeout", () => done({ ok: false, banner, inboxCount: null, error: "IMAP connection timed out." }));
    socket.on("error", (err) => done({ ok: false, banner, inboxCount: null, error: err.message }));

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (step === "greeting" && buffer.includes("\n")) {
        banner = buffer.trim().split(/\r?\n/)[0] ?? "";
        buffer = "";
        step = "login";
        const safeUser = username.replace(/"/g, '\\"');
        const safePass = password.replace(/"/g, '\\"');
        socket.write(`A1 LOGIN "${safeUser}" "${safePass}"\r\n`);
      } else if (step === "login" && /^A1\s+(OK|NO|BAD)/im.test(buffer)) {
        if (/^A1\s+(NO|BAD)/im.test(buffer)) {
          return done({ ok: false, banner, inboxCount: null, error: "IMAP authentication failed. Check email / app password." });
        }
        buffer = "";
        step = "select";
        socket.write("A2 SELECT INBOX\r\n");
      } else if (step === "select" && /^A2\s+(OK|NO|BAD)/im.test(buffer)) {
        const existsMatch = buffer.match(/\*\s+(\d+)\s+EXISTS/i);
        const inboxCount = existsMatch ? Number(existsMatch[1]) : 0;
        socket.write("A3 LOGOUT\r\n");
        done({ ok: true, banner, inboxCount });
      }
    });
  });
}

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  await ensureSessionMetadataColumns();
  const [sessions] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, expires_at, created_at, user_agent, ip_address, last_active_at
     FROM mailbox_sessions
     WHERE mailbox_id = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
     ORDER BY created_at DESC`,
    [auth.mailbox.id]
  );

  return ok({
    providers: MIGRATION_PROVIDERS,
    sessions: sessions.map((s) => ({
      id: String(s.id),
      created_at: String(s.created_at),
      expires_at: String(s.expires_at),
      last_active_at: s.last_active_at ? String(s.last_active_at) : null,
      user_agent: s.user_agent ? String(s.user_agent) : null,
      ip_address: s.ip_address ? String(s.ip_address) : null,
      is_current: Boolean(auth.mailbox.session_id && String(s.id) === auth.mailbox.session_id),
    })),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;
  const { mailbox } = auth;

  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData();
    const file = fd.get("file");
    if (!(file instanceof File)) {
      return fail("VALIDATION_ERROR", "An .eml or .mbox file is required.", 400);
    }
    const text = await file.text();
    const parsed = splitMboxOrEml(text);
    if (parsed.length === 0) {
      return fail("VALIDATION_ERROR", "No valid email messages found in file.", 400);
    }

    const [folderRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id, uid_next FROM mail_folders WHERE mailbox_id = ? AND name = 'INBOX' LIMIT 1",
      [mailbox.id]
    );
    const inbox = folderRows[0];
    if (!inbox) return fail("FOLDER_MISSING", "INBOX folder not found.", 400);

    let uidNext = Number(inbox.uid_next ?? 1);
    let imported = 0;
    let skipped = 0;

    for (const msg of parsed) {
      const [dup] = await getPool().query<mysql.RowDataPacket[]>(
        "SELECT id FROM messages WHERE mailbox_id = ? AND message_id_header = ? LIMIT 1",
        [mailbox.id, msg.messageId]
      );
      if (dup.length > 0) {
        skipped++;
        continue;
      }

      const msgId = crypto.randomUUID();
      const blobDir = path.join(MAIL_BLOB_ROOT, mailbox.id);
      await fs.mkdir(blobDir, { recursive: true });
      const blobPath = path.join(blobDir, `${msgId}.eml`);
      await fs.writeFile(blobPath, msg.raw, "utf8");

      await getPool().query(
        `INSERT INTO messages
          (id, mailbox_id, folder_id, imap_uid, message_id_header, trace_id, from_addr, subject, snippet, blob_path, size_bytes, is_read, is_starred)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, FALSE)`,
        [
          msgId,
          mailbox.id,
          inbox.id,
          uidNext++,
          msg.messageId,
          crypto.randomUUID(),
          msg.from,
          msg.subject,
          msg.bodySnippet,
          blobPath,
          Buffer.byteLength(msg.raw, "utf8"),
        ]
      );
      imported++;
    }

    await getPool().query("UPDATE mail_folders SET uid_next = ? WHERE id = ?", [
      uidNext,
      inbox.id,
    ]);

    return ok({ mode: "file", imported, skipped, total: parsed.length }, 201);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const host = typeof body.host === "string" ? body.host.trim() : "";
  const port = Number(body.port ?? 993);
  const useTls = body.tls !== false;
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!host || !username || !password || !Number.isFinite(port) || port < 1 || port > 65535) {
    return fail("VALIDATION_ERROR", "IMAP host, port, username, and password are required.", 400);
  }

  try {
    const result = await testImapConnection(host, port, useTls, username, password);
    if (!result.ok) {
      return fail("IMAP_MIGRATION_FAILED", result.error ?? "IMAP connection failed.", 400);
    }
    return ok({
      mode: "imap",
      connected: true,
      banner: result.banner,
      inbox_messages_found: result.inboxCount,
    });
  } catch (err) {
    return fail(
      "SSRF_OR_NETWORK_ERROR",
      err instanceof Error ? err.message : "Could not connect to IMAP host.",
      400
    );
  }
}
