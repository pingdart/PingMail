import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const res = await mailforgeFetch<unknown>("/mail/inbox?folder=Drafts&limit=50", {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  const drafts = Array.isArray(res.data)
    ? res.data
    : Array.isArray((res.data as Record<string, unknown> | null)?.messages)
      ? ((res.data as Record<string, unknown>).messages as unknown[])
      : [];
  return ok({ drafts });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await mailforgeFetch<Record<string, unknown>>("/mail", {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
    body: { ...body, isDraft: true, folder: "Drafts" },
  });
  if (!res.ok) return fail("DRAFT_SAVE_ERROR", res.errorMessage ?? "Failed to save draft", res.status);
  return ok(res.data ?? {}, 201);
}
