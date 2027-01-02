import { fail, ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const { id } = await context.params;
  const opts = { token: session.token, tenantId: session.user.tenant_id };

  const res = await mailforgeFetch<Record<string, unknown>>(
    `/domains/${encodeURIComponent(id)}/dns-records`,
    opts
  );

  if (res.ok && res.data) {
    return ok({
      domain: String(res.data.domain ?? id),
      records: Array.isArray(res.data.records) ? res.data.records : [],
      ...(res.data.dkim_previous ? { dkim_previous: res.data.dkim_previous } : {}),
    });
  }

  if (res.status === 404) {
    const fallback = await mailforgeFetch<Record<string, unknown>>(
      `/domains/${encodeURIComponent(id)}/client-settings`,
      opts
    );
    if (fallback.ok && fallback.data) {
      return ok({ domain: id, records: fallback.data.dns_records ?? [] });
    }
  }

  return fail("DNS_RECORDS_ERROR", res.errorMessage ?? "Failed to fetch DNS records.", res.status);
}
