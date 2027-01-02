import { fail, ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const res = await mailforgeFetch<unknown>("/audit/logs", {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) return fail("LOGS_ERROR", res.errorMessage ?? "Failed to load logs", res.status);

  const logs = Array.isArray(res.data)
    ? res.data
    : Array.isArray((res.data as Record<string, unknown> | null)?.logs)
      ? ((res.data as Record<string, unknown>).logs as unknown[])
      : [];

  return ok({ logs });
}
