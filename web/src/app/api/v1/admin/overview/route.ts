import os from "node:os";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { getInternalApiUrl } from "@/lib/runtime-config";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  try {
    const pool = getPool();
    const [[domainStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN dns_status = 'verified' THEN 1 ELSE 0 END) AS verified FROM domains"
    );
    const [[dkimStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS active_keys FROM dkim_keys WHERE is_active = 1"
    );
    const [[mailboxStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count, COALESCE(SUM(quota_mb), 0) * 1048576 AS quota_bytes FROM mailboxes"
    );
    const [[usageStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COALESCE(SUM(used_bytes), 0) AS used_bytes, COALESCE(SUM(message_count), 0) AS message_count FROM mailbox_usage"
    );
    const [[aliasStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM mailbox_aliases"
    );
    const [[fwdStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM mailbox_forwarding WHERE is_active = 1"
    );
    const [[queueDbStats]] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'delivering' THEN 1 ELSE 0 END) AS delivering,
         SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN status = 'dlq' THEN 1 ELSE 0 END) AS dlq
       FROM mail_queue`
    );
    const [[authStats]] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT
         SUM(CASE WHEN action = 'auth.login.success' THEN 1 ELSE 0 END) AS successes,
         SUM(CASE WHEN action = 'auth.login.failed' THEN 1 ELSE 0 END) AS failures
       FROM audit_logs
       WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`
    );
    const [[backupStats]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total, MAX(created_at) AS last_backup_at FROM backup_jobs"
    );
    const [[licenseRow]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT edition, status FROM licenses WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1"
    );
    const [recentAudit] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT id, action, target_type, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 5"
    );
    const [migrations] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT version, status, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 10"
    );

    const internalUrl = getInternalApiUrl();
    const internalSecret = process.env.INTERNAL_API_SECRET ?? "";
    let queueStats: Record<string, unknown> | null = null;

    try {
      const res = await fetch(`${internalUrl}/internal/queue/stats`, {
        headers: { "X-Internal-Secret": internalSecret },
        signal: AbortSignal.timeout(1500),
        cache: "no-store",
      });
      if (res.ok) {
        const body = (await res.json()) as { success?: boolean; data?: Record<string, unknown> };
        if (body.success && body.data) {
          queueStats = body.data;
        }
      }
    } catch {
      queueStats = null;
    }

    const totalMem = os.totalmem();
    const freeMem = os.freemem();

    return ok({
      domains_total: Number(domainStats?.total ?? 0),
      domains_verified: Number(domainStats?.verified ?? 0),
      dkim_active_keys: Number(dkimStats?.active_keys ?? 0),
      mailboxes_total: Number(mailboxStats?.total ?? 0),
      mailboxes_active: Number(mailboxStats?.active_count ?? 0),
      aliases_total: Number(aliasStats?.total ?? 0),
      forwarding_active: Number(fwdStats?.total ?? 0),
      storage_used_bytes: Number(usageStats?.used_bytes ?? 0),
      storage_quota_bytes: Number(mailboxStats?.quota_bytes ?? 0),
      messages_total: Number(usageStats?.message_count ?? 0),
      queue: queueStats,
      queue_db: {
        pending: Number(queueDbStats?.pending ?? 0),
        delivering: Number(queueDbStats?.delivering ?? 0),
        delivered: Number(queueDbStats?.delivered ?? 0),
        failed: Number(queueDbStats?.failed ?? 0),
        dlq: Number(queueDbStats?.dlq ?? 0),
      },
      auth_24h: {
        successes: Number(authStats?.successes ?? 0),
        failures: Number(authStats?.failures ?? 0),
      },
      backups: {
        total: Number(backupStats?.total ?? 0),
        last_backup_at: backupStats?.last_backup_at ? String(backupStats.last_backup_at) : null,
      },
      license_edition: licenseRow?.edition ? String(licenseRow.edition) : "free",
      recent_audit: recentAudit.map((row) => ({
        id: String(row.id),
        action: String(row.action),
        target_type: row.target_type ? String(row.target_type) : "",
        created_at: String(row.created_at),
      })),
      runtime: {
        uptime_seconds: Math.floor(process.uptime()),
        rss_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        system_mem_pct: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0,
        load_1m: Number((os.loadavg()[0] ?? 0).toFixed(2)),
      },
      migrations,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load admin overview";
    return fail("OVERVIEW_ERROR", message, 500);
  }
}
