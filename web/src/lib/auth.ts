import crypto from "node:crypto";
import { cookies } from "next/headers";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import { hashSessionToken } from "./crypto.ts";

export { hashPassword, verifyPassword, hashSessionToken } from "./crypto.ts";

export const SESSION_COOKIE_NAME = "pingdart_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export async function createSession(userId: string): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await getPool().query(
    "INSERT INTO user_sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)",
    [crypto.randomUUID(), userId, tokenHash, expiresAt]
  );

  return { rawToken, expiresAt };
}

export async function revokeSession(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await getPool().query(
    "UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND revoked_at IS NULL",
    [tokenHash]
  );
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  display_name: string;
  roles: string[];
}

export async function getAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT u.id, u.email, u.display_name
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.revoked_at IS NULL
       AND s.expires_at > CURRENT_TIMESTAMP
       AND u.status = 'active'
     LIMIT 1`,
    [tokenHash]
  );

  const user = rows[0];
  if (!user) return null;

  const [roleRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT r.name
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ?`,
    [user.id]
  );

  return {
    id: String(user.id),
    email: String(user.email),
    display_name: String(user.display_name),
    roles: roleRows.map((r) => String(r.name)),
  };
}
