import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch(`/domains/${encodeURIComponent(id)}/verify`, {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) return fail("DOMAIN_VERIFY_ERROR", res.errorMessage ?? "Verification failed", res.status);
  return ok(res.data ?? { verified: true });
}
