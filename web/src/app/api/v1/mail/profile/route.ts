import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const res = await mailforgeFetch<Record<string, unknown>>("/users/me/profile", {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) {
    return ok({
      profile: {
        id: session.user.id,
        email: session.user.email,
        display_name: session.user.display_name,
      },
    });
  }
  return ok({ profile: res.data });
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await mailforgeFetch("/users/me/profile", {
    method: "PATCH",
    token: session.token,
    tenantId: session.user.tenant_id,
    body,
  });
  if (!res.ok) return fail("PROFILE_UPDATE_ERROR", res.errorMessage ?? "Update failed", res.status);
  return ok({ profile: res.data });
}
