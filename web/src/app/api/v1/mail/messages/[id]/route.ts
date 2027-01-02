import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch<Record<string, unknown>>(`/mail/${encodeURIComponent(id)}`, {
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok || !res.data) {
    return fail("MESSAGE_NOT_FOUND", res.errorMessage ?? "Message not found.", res.status);
  }

  const m = res.data;
  return ok({
    message: {
      id: String(m.id ?? id),
      from_addr: String(m.from ?? m.from_addr ?? ""),
      to_addr: Array.isArray(m.to) ? m.to.join(", ") : String(m.to ?? m.to_addr ?? ""),
      cc_addr: Array.isArray(m.cc) ? m.cc.join(", ") : String(m.cc ?? m.cc_addr ?? ""),
      subject: String(m.subject ?? "(No subject)"),
      body_text: String(m.text ?? m.body_text ?? ""),
      body_html: String(m.html ?? m.body_html ?? ""),
      is_read: Boolean(m.isRead ?? m.is_read ?? true),
      is_starred: Boolean(m.isStarred ?? m.is_starred ?? false),
      received_at: String(m.receivedAt ?? m.received_at ?? m.created_at ?? new Date().toISOString()),
      attachments: Array.isArray(m.attachments) ? m.attachments : [],
      headers: m.headers ?? {},
    },
  });
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const { id } = await context.params;
  const res = await mailforgeFetch(`/mail/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token: session.token,
    tenantId: session.user.tenant_id,
  });
  if (!res.ok) return fail("DELETE_FAILED", res.errorMessage ?? "Delete failed.", res.status);
  return ok({ deleted: true });
}
