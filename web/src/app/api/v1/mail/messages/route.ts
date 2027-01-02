import { fail, ok } from "@/lib/api-response";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(req: Request) {
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const url = new URL(req.url);
  const folder = url.searchParams.get("folder_id") || url.searchParams.get("folder") || "INBOX";
  const limit = url.searchParams.get("limit") || "50";
  const page = url.searchParams.get("page") || "1";

  const res = await mailforgeFetch<unknown>(
    `/mail/inbox?folder=${encodeURIComponent(folder)}&limit=${encodeURIComponent(limit)}&page=${encodeURIComponent(page)}`,
    {
      token: session.token,
      tenantId: session.user.tenant_id,
    }
  );

  if (!res.ok) {
    return fail("MAIL_FETCH_ERROR", res.errorMessage ?? "Failed to fetch messages.", res.status);
  }

  const rawList = Array.isArray(res.data)
    ? (res.data as Record<string, unknown>[])
    : Array.isArray((res.data as Record<string, unknown> | null)?.messages)
      ? ((res.data as Record<string, unknown>).messages as Record<string, unknown>[])
      : Array.isArray((res.data as Record<string, unknown> | null)?.items)
        ? ((res.data as Record<string, unknown>).items as Record<string, unknown>[])
        : [];

  const messages = rawList.map((m) => ({
    id: String(m.id ?? m.mail_id ?? ""),
    folder_id: String(m.folder ?? folder),
    from_addr: String(m.from ?? m.from_addr ?? m.sender ?? ""),
    to_addr: Array.isArray(m.to) ? m.to.join(", ") : String(m.to ?? m.to_addr ?? ""),
    subject: String(m.subject ?? "(No subject)"),
    snippet: String(m.snippet ?? m.preview ?? ""),
    is_read: Boolean(m.isRead ?? m.is_read ?? false),
    is_starred: Boolean(m.isStarred ?? m.is_starred ?? false),
    has_attachments: Boolean(m.hasAttachments ?? m.has_attachments ?? false),
    received_at: String(m.receivedAt ?? m.received_at ?? m.createdAt ?? m.created_at ?? new Date().toISOString()),
    trace_id: m.trace_id ? String(m.trace_id) : null,
  }));

  return ok({ messages, total: messages.length });
}
