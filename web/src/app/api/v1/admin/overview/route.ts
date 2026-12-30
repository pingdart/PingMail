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
    const [[domainCount]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM domains"
    );
    const [[mailboxCount]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count FROM mailboxes"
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

    return ok({
      domains_total: Number(domainCount?.total ?? 0),
      mailboxes_total: Number(mailboxCount?.total ?? 0),
      mailboxes_active: Number(mailboxCount?.active_count ?? 0),
      queue: queueStats,
      migrations,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load admin overview";
    return fail("OVERVIEW_ERROR", message, 500);
  }
}
