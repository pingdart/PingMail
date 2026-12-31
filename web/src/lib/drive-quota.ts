import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import type { DbConnectionLike } from "./sqlite-adapter.ts";

/**
 * Default per-user PingMail Drive allocation: 1 GB (1,073,741,824 bytes).
 */
export const DEFAULT_DRIVE_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GB
export const MIN_DRIVE_QUOTA_BYTES = 1024 * 1024; // 1 MB
export const MAX_DRIVE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024 * 1024; // 10 TB

export type DriveQuotaLevel = "normal" | "warning" | "critical" | "full";

export interface DriveQuotaStatus {
  used_bytes: number;
  allocated_bytes: number;
  remaining_bytes: number;
  over_quota_bytes: number;
  percent_used: number;
  level: DriveQuotaLevel;
  status_label: string;
  warning_message: string | null;
  can_upload: boolean;
}

export interface AdminDriveUserRow {
  mailbox_id: string;
  email: string;
  display_name: string;
  mailbox_status: "active" | "suspended";
  allocated_bytes: number;
  used_bytes: number;
  remaining_bytes: number;
  over_quota_bytes: number;
  percent_used: number;
  level: DriveQuotaLevel;
  status_label: string;
  file_count: number;
  trashed_bytes: number;
}

export function formatDriveBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function parseDriveQuotaToBytes(
  value: unknown,
  unit: unknown
): { bytes?: number; error?: string } {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return { error: "Allocation value must be a positive number." };
  }
  const normalizedUnit = String(unit ?? "MB").toUpperCase();
  let multiplier = 1024 * 1024;
  if (normalizedUnit === "GB") {
    multiplier = 1024 * 1024 * 1024;
  } else if (normalizedUnit !== "MB") {
    return { error: "Unit must be MB or GB." };
  }
  const bytes = Math.round(num * multiplier);
  if (bytes < MIN_DRIVE_QUOTA_BYTES) {
    return { error: "Minimum Drive allocation is 1 MB." };
  }
  if (bytes > MAX_DRIVE_QUOTA_BYTES) {
    return { error: "Maximum Drive allocation is 10 TB (10,240 GB)." };
  }
  return { bytes };
}

export function computeDriveQuotaStatus(
  usedBytes: number,
  allocatedBytes: number
): DriveQuotaStatus {
  const safeUsed = Math.max(0, Number(usedBytes) || 0);
  const safeAllocated = Math.max(0, Number(allocatedBytes) || 0);
  const remaining = Math.max(0, safeAllocated - safeUsed);
  const overQuota = Math.max(0, safeUsed - safeAllocated);

  const rawPct = safeAllocated > 0 ? (safeUsed / safeAllocated) * 100 : 100;
  const percentUsed = Math.min(100, Math.round(rawPct * 10) / 10);

  let level: DriveQuotaLevel = "normal";
  let statusLabel = "Normal";
  let warningMessage: string | null = null;

  if (safeAllocated === 0 || safeUsed >= safeAllocated) {
    level = "full";
    statusLabel = "Full";
    warningMessage =
      overQuota > 0
        ? `Storage full (over quota by ${formatDriveBytes(overQuota)}) — contact admin or delete files.`
        : "Storage full — contact admin or delete files.";
  } else if (percentUsed >= 90) {
    level = "critical";
    statusLabel = "Critical";
    warningMessage = `Storage almost full (${percentUsed.toFixed(1)}% used) — contact admin or delete files.`;
  } else if (percentUsed >= 80) {
    level = "warning";
    statusLabel = "Warning";
    warningMessage = `Storage warning (${percentUsed.toFixed(1)}% used) — consider freeing up space soon.`;
  }

  return {
    used_bytes: safeUsed,
    allocated_bytes: safeAllocated,
    remaining_bytes: remaining,
    over_quota_bytes: overQuota,
    percent_used: percentUsed,
    level,
    status_label: statusLabel,
    warning_message: warningMessage,
    can_upload: safeUsed < safeAllocated,
  };
}

/**
 * Drive Usage Counting Rules:
 * - Counts all stored file bytes owned by the user (`workspace_drive_files.owner_mailbox_id`),
 *   including all file versions in `workspace_drive_versions` and files in Trash/Recycle Bin.
 * - Moving a file to Trash does NOT free space; only permanent deletion frees space.
 * - Shared files count solely against the owner's quota, never against recipients.
 * - Folders themselves count 0 bytes.
 */
export const DRIVE_USED_BYTES_SQL = `
  SELECT COALESCE(SUM(
    COALESCE(
      (SELECT SUM(v.size_bytes) FROM workspace_drive_versions v WHERE v.file_id = f.id),
      f.size_bytes
    )
  ), 0) AS used_bytes
  FROM workspace_drive_files f
  WHERE f.owner_mailbox_id = ?
`;

export async function getDriveUsedBytes(
  mailboxId: string,
  conn?: DbConnectionLike
): Promise<number> {
  const executor = conn ?? (getPool() as unknown as DbConnectionLike);
  const [rows] = await executor.query<mysql.RowDataPacket[]>(
    DRIVE_USED_BYTES_SQL,
    [mailboxId]
  );
  return Number(rows[0]?.used_bytes ?? 0);
}

export async function getDefaultDriveQuotaBytes(): Promise<number> {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT setting_value FROM server_settings WHERE setting_key = 'drive_default_quota_bytes' LIMIT 1"
    );
    const val = Number(rows[0]?.setting_value ?? 0);
    if (Number.isFinite(val) && val >= MIN_DRIVE_QUOTA_BYTES && val <= MAX_DRIVE_QUOTA_BYTES) {
      return Math.round(val);
    }
  } catch {
    // Fall back to built-in default
  }
  return DEFAULT_DRIVE_QUOTA_BYTES;
}

export async function setDefaultDriveQuotaBytes(
  quotaBytes: number,
  actorId: string
): Promise<number> {
  const clamped = Math.round(
    Math.max(MIN_DRIVE_QUOTA_BYTES, Math.min(MAX_DRIVE_QUOTA_BYTES, quotaBytes))
  );
  const pool = getPool();
  const prev = await getDefaultDriveQuotaBytes();
  await pool.query(
    `INSERT INTO server_settings (setting_key, setting_value) VALUES ('drive_default_quota_bytes', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [String(clamped)]
  );
  await pool
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'drive.default_quota.updated', 'server_settings', 'drive_default_quota_bytes', ?)",
      [
        crypto.randomUUID(),
        actorId,
        JSON.stringify({ previous_bytes: prev, new_bytes: clamped }),
      ]
    )
    .catch(() => {});
  return clamped;
}

export async function getMailboxDriveQuotaStatus(
  mailboxId: string
): Promise<DriveQuotaStatus> {
  const pool = getPool();
  const [[mbRow]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT drive_quota_bytes FROM mailboxes WHERE id = ? LIMIT 1",
    [mailboxId]
  );
  const allocatedBytes = Number(mbRow?.drive_quota_bytes ?? DEFAULT_DRIVE_QUOTA_BYTES);
  const usedBytes = await getDriveUsedBytes(mailboxId);
  return computeDriveQuotaStatus(usedBytes, allocatedBytes);
}

/**
 * Executes a Drive byte-adding operation inside a DB transaction with a row-level
 * lock (`FOR UPDATE` on MySQL, `BEGIN IMMEDIATE` on SQLite) on the owner's mailbox row
 * so concurrent uploads cannot race past the allocated quota.
 */
export async function runWithDriveQuotaCheck<T>(
  mailboxId: string,
  incomingBytes: number,
  work: (conn: DbConnectionLike, status: DriveQuotaStatus) => Promise<T>
): Promise<
  | { ok: true; result: T; status: DriveQuotaStatus }
  | { ok: false; status: DriveQuotaStatus; incomingBytes: number }
> {
  const pool = getPool() as unknown as { getConnection(): Promise<DbConnectionLike> };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [mbRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, drive_quota_bytes FROM mailboxes WHERE id = ? LIMIT 1 FOR UPDATE",
      [mailboxId]
    );
    if (mbRows.length === 0) {
      throw new Error("MAILBOX_NOT_FOUND");
    }
    const allocatedBytes = Number(mbRows[0].drive_quota_bytes ?? DEFAULT_DRIVE_QUOTA_BYTES);
    const usedBytes = await getDriveUsedBytes(mailboxId, conn);

    if (usedBytes + incomingBytes > allocatedBytes) {
      await conn.rollback();
      return {
        ok: false,
        status: computeDriveQuotaStatus(usedBytes, allocatedBytes),
        incomingBytes,
      };
    }

    const preStatus = computeDriveQuotaStatus(usedBytes, allocatedBytes);
    const result = await work(conn, preStatus);
    await conn.commit();

    const afterStatus = computeDriveQuotaStatus(usedBytes + incomingBytes, allocatedBytes);
    return { ok: true, result, status: afterStatus };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateMailboxDriveQuota(params: {
  mailboxId: string;
  newQuotaBytes: number;
  actorId: string;
}): Promise<{
  updated: boolean;
  reason?: "NOT_FOUND" | "BELOW_USED_SPACE";
  used_bytes?: number;
  previous_bytes?: number;
  new_bytes?: number;
}> {
  const pool = getPool() as unknown as { getConnection(): Promise<DbConnectionLike> };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [mbRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, email, drive_quota_bytes FROM mailboxes WHERE id = ? LIMIT 1 FOR UPDATE",
      [params.mailboxId]
    );
    if (mbRows.length === 0) {
      await conn.rollback();
      return { updated: false, reason: "NOT_FOUND" };
    }

    const previousBytes = Number(mbRows[0].drive_quota_bytes ?? DEFAULT_DRIVE_QUOTA_BYTES);
    const usedBytes = await getDriveUsedBytes(params.mailboxId, conn);

    if (params.newQuotaBytes < usedBytes) {
      await conn.rollback();
      return {
        updated: false,
        reason: "BELOW_USED_SPACE",
        used_bytes: usedBytes,
        previous_bytes: previousBytes,
        new_bytes: params.newQuotaBytes,
      };
    }

    await conn.query("UPDATE mailboxes SET drive_quota_bytes = ? WHERE id = ?", [
      params.newQuotaBytes,
      params.mailboxId,
    ]);

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'drive.quota.updated', 'mailbox', ?, ?)",
      [
        crypto.randomUUID(),
        params.actorId,
        params.mailboxId,
        JSON.stringify({
          email: String(mbRows[0].email),
          previous_bytes: previousBytes,
          new_bytes: params.newQuotaBytes,
          used_bytes: usedBytes,
        }),
      ]
    );

    await conn.commit();
    return {
      updated: true,
      previous_bytes: previousBytes,
      new_bytes: params.newQuotaBytes,
      used_bytes: usedBytes,
    };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function listAdminDriveQuotas(params?: {
  search?: string;
  sortBy?: "usage_desc" | "usage_asc" | "email_asc";
}): Promise<{
  users: AdminDriveUserRow[];
  total_allocated_bytes: number;
  total_used_bytes: number;
  default_quota_bytes: number;
}> {
  const pool = getPool();
  const where: string[] = [];
  const args: unknown[] = [];

  if (params?.search?.trim()) {
    where.push("(m.email LIKE ? OR m.display_name LIKE ?)");
    const like = `%${params.search.trim()}%`;
    args.push(like, like);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT
       m.id AS mailbox_id,
       m.email,
       m.display_name,
       m.status AS mailbox_status,
       m.drive_quota_bytes,
       COALESCE((
         SELECT SUM(
           COALESCE(
             (SELECT SUM(v.size_bytes) FROM workspace_drive_versions v WHERE v.file_id = f.id),
             f.size_bytes
           )
         )
         FROM workspace_drive_files f
         WHERE f.owner_mailbox_id = m.id
       ), 0) AS used_bytes,
       COALESCE((
         SELECT SUM(
           COALESCE(
             (SELECT SUM(v.size_bytes) FROM workspace_drive_versions v WHERE v.file_id = f.id),
             f.size_bytes
           )
         )
         FROM workspace_drive_files f
         WHERE f.owner_mailbox_id = m.id AND f.is_trashed = TRUE
       ), 0) AS trashed_bytes,
       (SELECT COUNT(*) FROM workspace_drive_files f WHERE f.owner_mailbox_id = m.id AND f.is_trashed = FALSE) AS file_count
     FROM mailboxes m
     ${whereSql}
     ORDER BY m.email ASC`,
    args
  );

  let totalAllocated = 0;
  let totalUsed = 0;

  const users: AdminDriveUserRow[] = rows.map((r) => {
    const allocated = Number(r.drive_quota_bytes ?? DEFAULT_DRIVE_QUOTA_BYTES);
    const used = Number(r.used_bytes ?? 0);
    totalAllocated += allocated;
    totalUsed += used;
    const status = computeDriveQuotaStatus(used, allocated);

    return {
      mailbox_id: String(r.mailbox_id),
      email: String(r.email),
      display_name: String(r.display_name),
      mailbox_status: r.mailbox_status === "suspended" ? "suspended" : "active",
      allocated_bytes: status.allocated_bytes,
      used_bytes: status.used_bytes,
      remaining_bytes: status.remaining_bytes,
      over_quota_bytes: status.over_quota_bytes,
      percent_used: status.percent_used,
      level: status.level,
      status_label: status.status_label,
      file_count: Number(r.file_count ?? 0),
      trashed_bytes: Number(r.trashed_bytes ?? 0),
    };
  });

  if (params?.sortBy === "usage_desc") {
    users.sort((a, b) => b.percent_used - a.percent_used || b.used_bytes - a.used_bytes);
  } else if (params?.sortBy === "usage_asc") {
    users.sort((a, b) => a.percent_used - b.percent_used || a.used_bytes - b.used_bytes);
  }

  const defaultQuotaBytes = await getDefaultDriveQuotaBytes();

  return {
    users,
    total_allocated_bytes: totalAllocated,
    total_used_bytes: totalUsed,
    default_quota_bytes: defaultQuotaBytes,
  };
}
