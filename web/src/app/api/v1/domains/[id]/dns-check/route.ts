import { fail, ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch(`/domains/${encodeURIComponent(id)}/health-check`, {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) return fail("DNS_CHECK_ERROR", res.errorMessage ?? "DNS check failed", res.status);
  return ok(res.data ?? {});
}
