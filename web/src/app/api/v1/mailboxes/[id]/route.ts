import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await mailforgeFetch(`/users/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token: session.token,
    tenantId: session.user.tenant_id,
    body,
  });
  if (!res.ok) return fail("MAILBOX_UPDATE_ERROR", res.errorMessage ?? "Update failed", res.status);
  return ok({ mailbox: res.data });
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch(`/users/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) return fail("MAILBOX_DELETE_ERROR", res.errorMessage ?? "Delete failed", res.status);
  return ok({ deleted: true });
}
