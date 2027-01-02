import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const res = await mailforgeFetch<unknown>("/users", {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) {
    return fail("MAILBOX_LIST_ERROR", res.errorMessage ?? "Failed to list mailboxes", res.status);
  }

  const rawList = Array.isArray(res.data)
    ? (res.data as Record<string, unknown>[])
    : Array.isArray((res.data as Record<string, unknown> | null)?.users)
      ? ((res.data as Record<string, unknown>).users as Record<string, unknown>[])
      : [];

  const mailboxes = rawList.map((u) => ({
    id: String(u.id ?? u.user_id ?? u.email ?? ""),
    domain_id: String(u.domain_id ?? ""),
    email: String(u.email ?? ""),
    display_name: String(u.display_name ?? u.name ?? u.email ?? ""),
    quota_mb: Number(u.quota_mb ?? 5120),
    used_bytes: Number(u.used_bytes ?? 0),
    status: String(u.status ?? "active"),
    created_at: String(u.created_at ?? new Date().toISOString()),
  }));

  return ok({ mailboxes, total: mailboxes.length });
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

  const res = await mailforgeFetch<Record<string, unknown>>("/users", {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
    body: {
      email: body.email,
      display_name: body.display_name,
      name: body.display_name,
      password: body.password,
      domain_id: body.domain_id,
      quota_mb: body.quota_mb,
    },
  });

  if (!res.ok) {
    return fail("MAILBOX_CREATE_ERROR", res.errorMessage ?? "Failed to create mailbox", res.status);
  }
  return ok({ mailbox: res.data }, 201);
}
