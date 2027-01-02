import os from "node:os";
import { fail, ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) {
    return fail("UNAUTHORIZED", "Authentication required.", 401);
  }

  const { token, user } = session;
  const opts = { token, tenantId: user.tenant_id, timeoutMs: 3000 };

  const [dashRes, domainsRes, usersRes, queuesRes, auditRes] = await Promise.all([
    mailforgeFetch<Record<string, unknown>>("/system/dashboard", opts),
    mailforgeFetch<unknown>("/domains", opts),
    mailforgeFetch<unknown>("/users", opts),
    mailforgeFetch<Record<string, unknown>>("/analytics/queues", opts),
    mailforgeFetch<unknown>("/audit/logs", opts),
  ]);

  const dash = (dashRes.data ?? {}) as Record<string, unknown>;
  const domainsList = Array.isArray(domainsRes.data)
    ? domainsRes.data
    : Array.isArray((domainsRes.data as Record<string, unknown> | null)?.domains)
      ? ((domainsRes.data as Record<string, unknown>).domains as unknown[])
      : [];
  const usersList = Array.isArray(usersRes.data)
    ? usersRes.data
    : Array.isArray((usersRes.data as Record<string, unknown> | null)?.users)
      ? ((usersRes.data as Record<string, unknown>).users as unknown[])
      : [];
  const auditList = Array.isArray(auditRes.data)
    ? (auditRes.data as Record<string, unknown>[])
    : Array.isArray((auditRes.data as Record<string, unknown> | null)?.logs)
      ? ((auditRes.data as Record<string, unknown>).logs as Record<string, unknown>[])
      : [];

  const q = (queuesRes.data ?? {}) as Record<string, unknown>;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  return ok({
    domains_total: Number(dash.domains_total ?? domainsList.length ?? 0),
    domains_verified: Number(
      dash.domains_verified ??
        domainsList.filter((d) => {
          const r = d as Record<string, unknown>;
          return r.dns_status === "verified" || r.verified === true || r.status === "ready";
        }).length
    ),
    dkim_active_keys: Number(dash.dkim_active_keys ?? domainsList.length ?? 0),
    mailboxes_total: Number(dash.mailboxes_total ?? usersList.length ?? 0),
    mailboxes_active: Number(dash.mailboxes_active ?? usersList.length ?? 0),
    aliases_total: Number(dash.aliases_total ?? 0),
    forwarding_active: Number(dash.forwarding_active ?? 0),
    storage_used_bytes: Number(dash.storage_used_bytes ?? 0),
    storage_quota_bytes: Number(dash.storage_quota_bytes ?? 0),
    messages_total: Number(dash.messages_total ?? 0),
    queue: queuesRes.ok ? q : null,
    queue_db: {
      pending: Number(q.pending ?? 0),
      delivering: Number(q.delivering ?? 0),
      delivered: Number(q.delivered ?? q.delivered_total ?? 0),
      failed: Number(q.failed ?? 0),
      dlq: Number(q.dlq ?? 0),
    },
    auth_24h: {
      successes: Number((dash.auth_24h as Record<string, unknown> | undefined)?.successes ?? 0),
      failures: Number((dash.auth_24h as Record<string, unknown> | undefined)?.failures ?? 0),
    },
    backups: { total: 0, last_backup_at: null },
    license_edition: String(dash.license_edition ?? "mailforge"),
    recent_audit: auditList.slice(0, 5).map((row, idx) => ({
      id: String(row.id ?? idx),
      action: String(row.action ?? row.event ?? "audit"),
      target_type: String(row.target_type ?? row.resource ?? ""),
      created_at: String(row.created_at ?? row.timestamp ?? new Date().toISOString()),
    })),
    runtime: {
      uptime_seconds: Math.floor(process.uptime()),
      rss_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      system_mem_pct: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0,
      system_total_mb: Math.round(totalMem / 1024 / 1024),
      load_1m: Number((os.loadavg()[0] ?? 0).toFixed(2)),
      cpu_cores: os.cpus().length || 1,
      platform: os.platform(),
    },
    migrations: [],
  });
}
