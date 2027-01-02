import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const res = await mailforgeFetch<unknown>("/domains", {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) {
    return fail("DOMAIN_LIST_ERROR", res.errorMessage ?? "Failed to list domains", res.status);
  }

  const rawList = Array.isArray(res.data)
    ? (res.data as Record<string, unknown>[])
    : Array.isArray((res.data as Record<string, unknown> | null)?.domains)
      ? ((res.data as Record<string, unknown>).domains as Record<string, unknown>[])
      : [];

  const domains = rawList.map((d) => ({
    id: String(d.id ?? d.domain_id ?? d.domain ?? ""),
    domain: String(d.domain ?? d.domain_name ?? ""),
    status: String(d.status ?? (d.verified ? "ready" : "pending_dns")),
    dns_status: String(d.dns_status ?? (d.verified ? "verified" : "not_verified")),
    is_default: Boolean(d.is_default ?? d.is_primary),
    receiving_enabled: Boolean(d.receiving_enabled ?? true),
    dkim_enabled: Boolean(d.dkim_enabled ?? true),
    daily_send_limit: Number(d.daily_send_limit ?? 1000),
    created_at: String(d.created_at ?? new Date().toISOString()),
  }));

  return ok({ domains });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }

  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const res = await mailforgeFetch<Record<string, unknown>>("/domains", {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
    body,
  });

  if (!res.ok) {
    return fail("DOMAIN_CREATE_ERROR", res.errorMessage ?? "Failed to create domain", res.status);
  }
  return ok({ domain: res.data }, 201);
}
