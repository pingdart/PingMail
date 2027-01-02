import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch(`/auth/api-keys/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token: session.token,
    tenantId: session.user.tenant_id,
  });

  if (!res.ok) {
    return fail("API_KEY_REVOKE_ERROR", res.errorMessage ?? "Failed to revoke API key.", res.status);
  }
  return ok({ revoked: true, id });
}
