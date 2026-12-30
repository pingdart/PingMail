import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import { FREE_ENTITLEMENTS } from "./plans.ts";

export interface DomainRecord {
  id: string;
  domain: string;
  status: "pending_dns" | "ready" | "suspended";
  dns_status: "not_verified" | "incomplete" | "verified";
  is_default: boolean;
  receiving_enabled: boolean;
  dkim_enabled: boolean;
  daily_send_limit: number;
  verification_token: string | null;
  verified_at: string | null;
  created_at: string;
}

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/\.+$/, "");
}

export function isValidDomain(domain: string): boolean {
  if (!domain || domain.length > 253) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  return labels.every((label) => DOMAIN_LABEL_RE.test(label));
}

function mapDomainRow(row: mysql.RowDataPacket): DomainRecord {
  return {
    id: String(row.id),
    domain: String(row.domain),
    status: row.status,
    dns_status: row.dns_status,
    is_default: Boolean(row.is_default),
    receiving_enabled: Boolean(row.receiving_enabled),
    dkim_enabled: Boolean(row.dkim_enabled),
    daily_send_limit: Number(row.daily_send_limit ?? 1000),
    verification_token: row.verification_token ? String(row.verification_token) : null,
    verified_at: row.verified_at ? new Date(row.verified_at).toISOString() : null,
    created_at: new Date(row.created_at).toISOString(),
  };
}

export async function listDomains(): Promise<DomainRecord[]> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, domain, status, dns_status, is_default, receiving_enabled,
            dkim_enabled, daily_send_limit, verification_token, verified_at, created_at
     FROM domains
     ORDER BY is_default DESC, domain ASC`
  );
  return rows.map(mapDomainRow);
}

export async function getDomainById(id: string): Promise<DomainRecord | null> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, domain, status, dns_status, is_default, receiving_enabled,
            dkim_enabled, daily_send_limit, verification_token, verified_at, created_at
     FROM domains
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
  return rows[0] ? mapDomainRow(rows[0]) : null;
}

export async function createDomain(params: {
  domain: string;
  actorId: string;
  isDefault?: boolean;
  dailySendLimit?: number;
}): Promise<DomainRecord> {
  const normalized = normalizeDomain(params.domain);
  if (!isValidDomain(normalized)) {
    throw new Error("INVALID_DOMAIN");
  }

  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[licenseRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT max_domains FROM licenses WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1"
    );
    const maxDomains = Number(licenseRow?.max_domains ?? FREE_ENTITLEMENTS.max_domains);

    const [[countRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM domains"
    );
    if (Number(countRow?.cnt ?? 0) >= maxDomains) {
      throw new Error("DOMAIN_LIMIT_REACHED");
    }

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id FROM domains WHERE domain = ? LIMIT 1",
      [normalized]
    );
    if (existing) {
      throw new Error("DOMAIN_EXISTS");
    }

    const isFirst = Number(countRow?.cnt ?? 0) === 0;
    const setAsDefault = params.isDefault ?? isFirst;
    if (setAsDefault) {
      await conn.query("UPDATE domains SET is_default = FALSE WHERE is_default = TRUE");
    }

    const id = crypto.randomUUID();
    const verificationToken = `pingdart-verify=${crypto.randomBytes(16).toString("hex")}`;
    const dailyLimit = Math.max(1, Math.min(1_000_000, params.dailySendLimit ?? 1000));

    await conn.query(
      `INSERT INTO domains (id, domain, status, dns_status, is_default, receiving_enabled, verification_token, daily_send_limit, dkim_enabled)
       VALUES (?, ?, 'pending_dns', 'not_verified', ?, TRUE, ?, ?, TRUE)`,
      [id, normalized, setAsDefault, verificationToken, dailyLimit]
    );

    await conn.query(
      "INSERT INTO domain_verifications (id, domain_id, method, token, status) VALUES (?, ?, 'dns_txt', ?, 'pending')",
      [crypto.randomUUID(), id, verificationToken]
    );

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'domain.created', 'domain', ?, ?)",
      [crypto.randomUUID(), params.actorId, id, JSON.stringify({ domain: normalized })]
    );

    await conn.commit();
    const created = await getDomainById(id);
    if (!created) throw new Error("DOMAIN_CREATE_FAILED");
    return created;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateDomain(
  id: string,
  actorId: string,
  patch: {
    domain?: string;
    status?: "pending_dns" | "ready" | "suspended";
    dns_status?: "not_verified" | "verified";
    is_default?: boolean;
    receiving_enabled?: boolean;
    dkim_enabled?: boolean;
    daily_send_limit?: number;
  }
): Promise<DomainRecord | null> {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, domain FROM domains WHERE id = ? LIMIT 1 FOR UPDATE",
      [id]
    );
    if (!existing) {
      await conn.rollback();
      return null;
    }

    if (patch.is_default === true) {
      await conn.query("UPDATE domains SET is_default = FALSE WHERE is_default = TRUE");
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    const effectiveDomain = patch.domain ? normalizeDomain(patch.domain) : String(existing.domain);

    if (patch.dns_status === "verified") {
      if (!effectiveDomain.endsWith(".local") && !effectiveDomain.endsWith(".test")) {
        await conn.rollback();
        throw new Error("Manual DNS verification override is only allowed for .local or .test domains.");
      }
      sets.push("dns_status = 'verified'", "verified_at = CURRENT_TIMESTAMP", "status = 'ready'");
    }

    if (patch.domain !== undefined) {
      const normalized = normalizeDomain(patch.domain);
      const oldDomain = String(existing.domain).toLowerCase();
      if (normalized !== oldDomain) {
        const [dup] = await conn.query<mysql.RowDataPacket[]>(
          "SELECT id FROM domains WHERE domain = ? AND id != ? LIMIT 1",
          [normalized, id]
        );
        if (dup.length > 0) {
          await conn.rollback();
          throw new Error(`Domain ${normalized} already exists.`);
        }
        sets.push("domain = ?", "dns_status = 'not_verified'", "status = 'pending_dns'");
        values.push(normalized);

        const [mbRows] = await conn.query<mysql.RowDataPacket[]>(
          "SELECT id, email FROM mailboxes WHERE domain_id = ?",
          [id]
        );
        for (const mb of mbRows) {
          const localPart = String(mb.email).split("@")[0] ?? "";
          if (localPart) {
            await conn.query("UPDATE mailboxes SET email = ? WHERE id = ?", [
              `${localPart}@${normalized}`,
              mb.id,
            ]);
          }
        }

        const [aliasRows] = await conn.query<mysql.RowDataPacket[]>(
          "SELECT id, alias_email FROM mailbox_aliases WHERE domain_id = ?",
          [id]
        );
        for (const al of aliasRows) {
          const localPart = String(al.alias_email).split("@")[0] ?? "";
          if (localPart) {
            await conn.query("UPDATE mailbox_aliases SET alias_email = ? WHERE id = ?", [
              `${localPart}@${normalized}`,
              al.id,
            ]);
          }
        }

        const [permRows] = await conn.query<mysql.RowDataPacket[]>(
          "SELECT id, grantee_email FROM workspace_drive_permissions WHERE domain_id = ?",
          [id]
        );
        for (const pm of permRows) {
          const localPart = String(pm.grantee_email).split("@")[0] ?? "";
          if (localPart) {
            await conn.query(
              "UPDATE workspace_drive_permissions SET grantee_email = ? WHERE id = ?",
              [`${localPart}@${normalized}`, pm.id]
            );
          }
        }
      }
    }

    if (patch.status !== undefined) {
      sets.push("status = ?");
      values.push(patch.status);
    }
    if (patch.is_default !== undefined) {
      sets.push("is_default = ?");
      values.push(patch.is_default);
    }
    if (patch.receiving_enabled !== undefined) {
      sets.push("receiving_enabled = ?");
      values.push(patch.receiving_enabled);
    }
    if (patch.dkim_enabled !== undefined) {
      sets.push("dkim_enabled = ?");
      values.push(patch.dkim_enabled);
    }
    if (patch.daily_send_limit !== undefined) {
      sets.push("daily_send_limit = ?");
      values.push(Math.max(1, Math.min(1_000_000, patch.daily_send_limit)));
    }

    if (sets.length > 0) {
      await conn.query(`UPDATE domains SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
    }

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'domain.updated', 'domain', ?, ?)",
      [crypto.randomUUID(), actorId, id, JSON.stringify(patch)]
    );

    await conn.commit();
    return getDomainById(id);
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function deleteDomain(
  id: string,
  actorId: string
): Promise<{ deleted: boolean; reason?: string }> {
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, domain, is_default FROM domains WHERE id = ? LIMIT 1 FOR UPDATE",
      [id]
    );
    if (!existing) {
      await conn.rollback();
      return { deleted: false, reason: "NOT_FOUND" };
    }

    const [[mbCount]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM mailboxes WHERE domain_id = ?",
      [id]
    );
    if (Number(mbCount?.cnt ?? 0) > 0) {
      await conn.rollback();
      return { deleted: false, reason: "DOMAIN_HAS_MAILBOXES" };
    }

    await conn.query("DELETE FROM domains WHERE id = ?", [id]);
    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'domain.deleted', 'domain', ?, ?)",
      [crypto.randomUUID(), actorId, id, JSON.stringify({ domain: existing.domain })]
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
