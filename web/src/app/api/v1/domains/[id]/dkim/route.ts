import { fail, ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch<Record<string, unknown>>(
    `/domains/${encodeURIComponent(id)}/dns-records`,
    { token: session.token, tenantId: session.user.tenant_id }
  );

  if (!res.ok) {
    return fail("DKIM_LIST_ERROR", res.errorMessage ?? "Failed to fetch DKIM keys.", res.status);
  }

  const data = res.data ?? {};
  const keys = Array.isArray(data.dkim_keys) ? data.dkim_keys : [];
  return ok({ domain_id: id, keys });
}
