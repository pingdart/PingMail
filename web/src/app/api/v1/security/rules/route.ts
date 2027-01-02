import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const opts = { token: session.token, tenantId: session.user.tenant_id };
  const [blockedRes, threatRes] = await Promise.all([
    mailforgeFetch<unknown>("/security/blocked-ips", opts),
    mailforgeFetch<unknown>("/security/threat-log", opts),
  ]);

  const blocked = Array.isArray(blockedRes.data)
    ? (blockedRes.data as Record<string, unknown>[])
    : Array.isArray((blockedRes.data as Record<string, unknown> | null)?.items)
      ? ((blockedRes.data as Record<string, unknown>).items as Record<string, unknown>[])
      : [];

  return ok({
    rules: blocked.map((r, i) => ({
      id: String(r.id ?? r.ip ?? i),
      type: "ip_block",
      value: String(r.ip ?? r.address ?? ""),
      action: "block",
      reason: String(r.reason ?? ""),
      created_at: String(r.created_at ?? new Date().toISOString()),
    })),
    threat_log: threatRes.data ?? [],
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await mailforgeFetch("/security/whitelist", {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
    body,
  });
  if (!res.ok) return fail("SECURITY_RULE_ERROR", res.errorMessage ?? "Failed", res.status);
  return ok(res.data ?? { saved: true }, 201);
}
