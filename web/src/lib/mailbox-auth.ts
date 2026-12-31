import crypto from "node:crypto";
import { cookies } from "next/headers";
import type mysql from "mysql2/promise";
import { fail } from "./api-response.ts";
import { hashSessionToken } from "./crypto.ts";
import { getPool } from "./db.ts";

export const MAILBOX_COOKIE_NAME = "pingdart_mailbox_session";
const MAILBOX_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

export interface AuthenticatedMailbox {
  id: string;
  domain_id: string;
  email: string;
  display_name: string;
  quota_mb: number;
  session_id?: string;
}

let sessionMetaChecked = false;

export async function ensureSessionMetadataColumns(): Promise<void> {
  if (sessionMetaChecked) return;
  const pool = getPool();
  for (const col of [
    "user_agent VARCHAR(512) NULL",
    "ip_address VARCHAR(128) NULL",
    "last_active_at DATETIME NULL",
  ]) {
    try {
      await pool.query(`ALTER TABLE mailbox_sessions ADD COLUMN ${col}`);
    } catch {
      // Column already exists
    }
  }
  sessionMetaChecked = true;
}

export async function createMailboxSession(
  mailboxId: string,
  credentialVersion: number,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<{ rawToken: string; expiresAt: Date }> {
  await ensureSessionMetadataColumns();
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + MAILBOX_SESSION_TTL_MS);
  const userAgent = (meta?.userAgent ?? "").slice(0, 500) || null;
  const ipAddress = (meta?.ipAddress ?? "").slice(0, 120) || null;

  await getPool().query(
    `INSERT INTO mailbox_sessions (id, mailbox_id, token_hash, credential_version, expires_at, user_agent, ip_address, last_active_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [crypto.randomUUID(), mailboxId, tokenHash, credentialVersion, expiresAt, userAgent, ipAddress]
  );

  return { rawToken, expiresAt };
}

export async function revokeMailboxSession(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await getPool().query(
    "UPDATE mailbox_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND revoked_at IS NULL",
    [tokenHash]
  );
}

export async function getAuthenticatedMailbox(): Promise<AuthenticatedMailbox | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(MAILBOX_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT s.id AS session_id, m.id, m.domain_id, m.email, m.display_name, m.quota_mb
     FROM mailbox_sessions s
     JOIN mailboxes m ON m.id = s.mailbox_id
     JOIN domains d ON d.id = m.domain_id
     WHERE s.token_hash = ?
       AND s.revoked_at IS NULL
       AND s.expires_at > CURRENT_TIMESTAMP
       AND s.credential_version = m.credential_version
       AND m.status = 'active'
       AND d.status != 'suspended'
     LIMIT 1`,
    [tokenHash]
  );

  const row = rows[0];
  if (!row) return null;

  await ensureSessionMetadataColumns();
  await getPool()
    .query("UPDATE mailbox_sessions SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?", [
      String(row.session_id),
    ])
    .catch(() => {});

  return {
    id: String(row.id),
    domain_id: String(row.domain_id),
    email: String(row.email),
    display_name: String(row.display_name),
    quota_mb: Number(row.quota_mb),
    session_id: String(row.session_id),
  };
}

export async function requireMailbox(): Promise<
  { mailbox: AuthenticatedMailbox; response?: never } | { mailbox?: never; response: Response }
> {
  const mailbox = await getAuthenticatedMailbox();
  if (!mailbox) {
    return { response: fail("UNAUTHORIZED", "Mailbox authentication required.", 401) };
  }
  return { mailbox };
}
