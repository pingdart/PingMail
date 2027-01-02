import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const res = await mailforgeFetch<unknown>("/auth/api-keys", {
    token: session.token,
    tenantId: session.user.tenant_id,
  });

  if (!res.ok) {
    if (res.status === 404) return ok({ keys: [] });
    return fail("API_KEY_LIST_ERROR", res.errorMessage ?? "Failed to list API keys.", res.status);
  }

  const keys = Array.isArray(res.data)
    ? res.data
    : Array.isArray((res.data as Record<string, unknown> | null)?.keys)
      ? ((res.data as Record<string, unknown>).keys as unknown[])
      : [];

  return ok({ keys });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await mailforgeFetch("/auth/api-keys", {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
    body: {
      name: body.name ?? "API Key",
      tenantId: session.user.tenant_id,
      ...(body.scopes ? { scopes: body.scopes } : {}),
      ...(body.allowed_domains || body.allowedDomains
        ? { allowedDomains: body.allowed_domains ?? body.allowedDomains }
        : {}),
    },
  });
  if (!res.ok) return fail("API_KEY_ERROR", res.errorMessage ?? "Failed to create API key", res.status);
  return ok(res.data ?? {}, 201);
}
