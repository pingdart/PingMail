import { ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const rootHealth = await mailforgeFetch<Record<string, unknown>>("/health", {
    isRoot: true,
    timeoutMs: 2000,
  });

  const session = await getMailforgeAdminSession();
  let sysHealth: Record<string, unknown> | null = null;
  if (session && rootHealth.ok) {
    const sysRes = await mailforgeFetch<Record<string, unknown>>("/system/health", {
      token: session.token,
      tenantId: session.user.tenant_id,
      timeoutMs: 2000,
    });
    if (sysRes.ok) sysHealth = sysRes.data;
  }

  const engineStatus = rootHealth.ok ? "healthy" : "unreachable";
  const dbStatus =
    (typeof sysHealth?.database === "string" && sysHealth.database) ||
    (rootHealth.ok ? "healthy" : "unreachable");
  const redisStatus =
    (typeof sysHealth?.redis === "string" && sysHealth.redis) ||
    (rootHealth.ok ? "healthy" : "unreachable");

  return ok({
    control_plane: "healthy",
    mysql: dbStatus,
    sqlite: "standby",
    database: dbStatus,
    database_engine: "mysql",
    redis: redisStatus,
    mail_engine: engineStatus,
    version: process.env.APP_VERSION ?? "0.1.0",
  });
}
