import { fail, ok } from "@/lib/api-response";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) {
    return fail("UNAUTHORIZED", "Authentication required.", 401);
  }

  const res = await mailforgeFetch<Record<string, unknown>>("/auth/me", {
    token: session.token,
    tenantId: session.user.tenant_id,
    timeoutMs: 3000,
  });

  if (res.ok && res.data) {
    const raw = (res.data.user as Record<string, unknown> | undefined) ?? res.data;
    return ok({
      user: {
        id: String(raw.id ?? session.user.id),
        email: String(raw.email ?? session.user.email),
        display_name: String(raw.display_name ?? raw.name ?? session.user.display_name),
        tenant_id: typeof raw.tenant_id === "string" ? raw.tenant_id : session.user.tenant_id,
        roles: Array.isArray(raw.roles) ? raw.roles.map(String) : session.user.roles,
      },
    });
  }

  if (res.status === 401) {
    return fail("UNAUTHORIZED", "Session expired or invalid.", 401);
  }

  return ok({ user: session.user });
}
