import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as { folder_id?: string; folder?: string };
  const folder = body.folder || body.folder_id || "INBOX";

  const res = await mailforgeFetch(`/mail/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token: session.token,
    tenantId: session.user.tenant_id,
    body: { folder },
  });
  if (!res.ok) return fail("MOVE_FAILED", res.errorMessage ?? "Move failed.", res.status);
  return ok({ id, folder });
}
