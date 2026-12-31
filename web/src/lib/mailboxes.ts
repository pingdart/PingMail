import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { hashPassword } from "./crypto.ts";
import { getPool } from "./db.ts";
import { DEFAULT_DRIVE_QUOTA_BYTES, getDefaultDriveQuotaBytes } from "./drive-quota.ts";
import { FREE_ENTITLEMENTS } from "./plans.ts";
import { getInternalApiUrl } from "./runtime-config.ts";

export interface MailboxSummary {
  id: string;
  domain_id: string;
  email: string;
  display_name: string;
  quota_mb: number;
  drive_quota_bytes: number;
  status: "active" | "suspended";
  used_bytes: number;
  message_count: number;
  last_login_at: string | null;
  created_at: string;
}

const LOCAL_PART_RE = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;
const DEFAULT_FOLDERS = ["INBOX", "Sent", "Drafts", "Archive", "Spam", "Trash"] as const;

export function buildMailboxEmail(localPartOrEmail: string, domain: string): string {
  const cleaned = localPartOrEmail.trim().toLowerCase();
  const normalizedDomain = domain.trim().toLowerCase();
  const localPart = cleaned.includes("@") ? cleaned.split("@")[0] : cleaned;

  if (
    !localPart ||
    localPart.length > 64 ||
    localPart.includes("..") ||
    !LOCAL_PART_RE.test(localPart)
  ) {
    throw new Error("INVALID_LOCAL_PART");
  }

  if (cleaned.includes("@") && cleaned.split("@")[1] !== normalizedDomain) {
    throw new Error("DOMAIN_MISMATCH");
  }

  return `${localPart}@${normalizedDomain}`;
}

function mapMailboxRow(row: mysql.RowDataPacket): MailboxSummary {
  return {
    id: String(row.id),
    domain_id: String(row.domain_id),
    email: String(row.email),
    display_name: String(row.display_name),
    quota_mb: Number(row.quota_mb),
    drive_quota_bytes: Number(row.drive_quota_bytes ?? DEFAULT_DRIVE_QUOTA_BYTES),
    status: row.status,
    used_bytes: Number(row.used_bytes ?? 0),
    message_count: Number(row.message_count ?? 0),
    last_login_at: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
    created_at: new Date(row.created_at).toISOString(),
  };
}

export async function listMailboxes(params?: {
  domainId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ mailboxes: MailboxSummary[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];

  if (params?.domainId) {
    where.push("m.domain_id = ?");
    args.push(params.domainId);
  }
  if (params?.search) {
    where.push("(m.email LIKE ? OR m.display_name LIKE ?)");
    const like = `%${params.search.trim()}%`;
    args.push(like, like);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(100, params?.limit ?? 50));
  const offset = Math.max(0, params?.offset ?? 0);

  const pool = getPool();
  const [[countRow]] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM mailboxes m ${whereSql}`,
    args
  );

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.domain_id, m.email, m.display_name, m.quota_mb, m.drive_quota_bytes, m.status, m.created_at,
            COALESCE(msg_agg.used_bytes, 0) AS used_bytes,
            COALESCE(msg_agg.message_count, 0) AS message_count,
            u.last_login_at
     FROM mailboxes m
     LEFT JOIN (
       SELECT mailbox_id, COUNT(*) AS message_count, COALESCE(SUM(size_bytes), 0) AS used_bytes
       FROM messages
       GROUP BY mailbox_id
     ) msg_agg ON msg_agg.mailbox_id = m.id
     LEFT JOIN mailbox_usage u ON u.mailbox_id = m.id
     ${whereSql}
     ORDER BY m.email ASC
     LIMIT ? OFFSET ?`,
    [...args, limit, offset]
  );

  return {
    mailboxes: rows.map(mapMailboxRow),
    total: Number(countRow?.total ?? 0),
  };
}

export async function getMailboxById(id: string): Promise<MailboxSummary | null> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.domain_id, m.email, m.display_name, m.quota_mb, m.drive_quota_bytes, m.status, m.created_at,
            COALESCE(msg_agg.used_bytes, 0) AS used_bytes,
            COALESCE(msg_agg.message_count, 0) AS message_count,
            u.last_login_at
     FROM mailboxes m
     LEFT JOIN (
       SELECT mailbox_id, COUNT(*) AS message_count, COALESCE(SUM(size_bytes), 0) AS used_bytes
       FROM messages
       WHERE mailbox_id = ?
       GROUP BY mailbox_id
     ) msg_agg ON msg_agg.mailbox_id = m.id
     LEFT JOIN mailbox_usage u ON u.mailbox_id = m.id
     WHERE m.id = ?
     LIMIT 1`,
    [id, id]
  );
  return rows[0] ? mapMailboxRow(rows[0]) : null;
}

export async function createMailbox(params: {
  domainId: string;
  email: string;
  displayName: string;
  password: string;
  quotaMb?: number;
  driveQuotaBytes?: number;
  actorId: string;
}): Promise<MailboxSummary> {
  if (params.password.length < 10) {
    throw new Error("WEAK_PASSWORD");
  }

  const passwordHash = await hashPassword(params.password);
  const pool = getPool();
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [[domainRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, domain, status FROM domains WHERE id = ? LIMIT 1 FOR UPDATE",
      [params.domainId]
    );
    if (!domainRow) {
      throw new Error("DOMAIN_NOT_FOUND");
    }
    if (domainRow.status === "suspended") {
      throw new Error("DOMAIN_SUSPENDED");
    }

    const fullEmail = buildMailboxEmail(params.email, String(domainRow.domain));

    const [[licenseRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT max_mailboxes FROM licenses WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1 FOR UPDATE"
    );
    const maxMailboxes = Number(licenseRow?.max_mailboxes ?? FREE_ENTITLEMENTS.max_mailboxes);

    const [[countRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM mailboxes"
    );
    if (Number(countRow?.cnt ?? 0) >= maxMailboxes) {
      throw new Error("MAILBOX_LIMIT_REACHED");
    }

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id FROM mailboxes WHERE email = ? LIMIT 1",
      [fullEmail]
    );
    if (existing) {
      throw new Error("MAILBOX_EXISTS");
    }

    const mailboxId = crypto.randomUUID();
    const quotaMb = Math.max(50, Math.min(1024 * 1024, params.quotaMb ?? 5120));
    const driveQuotaBytes = params.driveQuotaBytes ?? (await getDefaultDriveQuotaBytes());

    await conn.query(
      `INSERT INTO mailboxes (id, domain_id, email, display_name, password_hash, quota_mb, drive_quota_bytes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
      [
        mailboxId,
        params.domainId,
        fullEmail,
        params.displayName.trim(),
        passwordHash,
        quotaMb,
        driveQuotaBytes,
      ]
    );

    await conn.query(
      "INSERT INTO mailbox_usage (mailbox_id, used_bytes, message_count) VALUES (?, 0, 0)",
      [mailboxId]
    );

    const baseUidValidity = Math.floor(Date.now() / 1000);
    for (let i = 0; i < DEFAULT_FOLDERS.length; i++) {
      await conn.query(
        "INSERT INTO mail_folders (id, mailbox_id, name, uid_validity, uid_next) VALUES (?, ?, ?, ?, 1)",
        [crypto.randomUUID(), mailboxId, DEFAULT_FOLDERS[i], baseUidValidity + i]
      );
    }

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mailbox.created', 'mailbox', ?, ?)",
      [crypto.randomUUID(), params.actorId, mailboxId, JSON.stringify({ email: fullEmail, quota_mb: quotaMb })]
    );

    await conn.commit();
    const created = await getMailboxById(mailboxId);
    if (!created) throw new Error("MAILBOX_CREATE_FAILED");
    return created;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateMailbox(
  id: string,
  actorId: string,
  patch: {
    display_name?: string;
    quota_mb?: number;
    status?: "active" | "suspended";
  }
): Promise<MailboxSummary | null> {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id FROM mailboxes WHERE id = ? LIMIT 1 FOR UPDATE",
      [id]
    );
    if (!existing) {
      await conn.rollback();
      return null;
    }

    const sets: string[] = [];
    const values: unknown[] = [];

    if (patch.display_name !== undefined) {
      sets.push("display_name = ?");
      values.push(patch.display_name.trim());
    }
    if (patch.quota_mb !== undefined) {
      sets.push("quota_mb = ?");
      values.push(Math.max(50, Math.min(1024 * 1024, patch.quota_mb)));
    }
    if (patch.status !== undefined) {
      sets.push("status = ?");
      values.push(patch.status);
    }

    if (sets.length > 0) {
      await conn.query(`UPDATE mailboxes SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
    }

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mailbox.updated', 'mailbox', ?, ?)",
      [crypto.randomUUID(), actorId, id, JSON.stringify(patch)]
    );

    await conn.commit();
    return getMailboxById(id);
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function deleteMailbox(
  id: string,
  actorId: string
): Promise<{ deleted: boolean; reason?: string }> {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, email FROM mailboxes WHERE id = ? LIMIT 1 FOR UPDATE",
      [id]
    );
    if (!existing) {
      await conn.rollback();
      return { deleted: false, reason: "NOT_FOUND" };
    }

    // Suspend first so concurrent enqueue checks see non-active status under row lock.
    await conn.query("UPDATE mailboxes SET status = 'suspended' WHERE id = ?", [id]);

    const [[queuedRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM mail_queue WHERE recipient = ? AND status IN ('pending', 'delivering') FOR UPDATE",
      [existing.email]
    );
    if (Number(queuedRow?.cnt ?? 0) > 0) {
      await conn.rollback();
      return { deleted: false, reason: "MAILBOX_HAS_QUEUED_MAIL" };
    }

    await conn.query("DELETE FROM mailboxes WHERE id = ?", [id]);
    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mailbox.deleted', 'mailbox', ?, ?)",
      [crypto.randomUUID(), actorId, id, JSON.stringify({ email: existing.email })]
    );

    await conn.commit();
    return { deleted: true };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Resets a mailbox password using Argon2id, bumps credential_version,
 * revokes all active mailbox_sessions, and notifies the Rust engine cache.
 */
export async function resetMailboxPassword(
  id: string,
  newPassword: string,
  actorId: string
): Promise<{ updated: boolean; email?: string }> {
  if (newPassword.length < 10) {
    throw new Error("WEAK_PASSWORD");
  }

  const passwordHash = await hashPassword(newPassword);
  const pool = getPool();
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, email FROM mailboxes WHERE id = ? LIMIT 1 FOR UPDATE",
      [id]
    );
    if (!existing) {
      await conn.rollback();
      return { updated: false };
    }

    await conn.query(
      "UPDATE mailboxes SET password_hash = ?, credential_version = credential_version + 1 WHERE id = ?",
      [passwordHash, id]
    );

    await conn.query(
      "UPDATE mailbox_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE mailbox_id = ? AND revoked_at IS NULL",
      [id]
    );

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mailbox.password.reset', 'mailbox', ?, ?)",
      [crypto.randomUUID(), actorId, id, JSON.stringify({ email: existing.email })]
    );

    await conn.commit();

    // Best-effort cache invalidation on Rust Data Plane (:8080).
    const internalUrl = getInternalApiUrl();
    const internalSecret = process.env.INTERNAL_API_SECRET ?? "";
    if (internalSecret) {
      await fetch(`${internalUrl}/internal/auth/invalidate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Secret": internalSecret,
        },
        body: JSON.stringify({ email: existing.email }),
        signal: AbortSignal.timeout(1000),
      }).catch(() => {});
    }

    return { updated: true, email: String(existing.email) };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
