import { fail, ok } from "@/lib/api-response";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

const STANDARD_FOLDERS = ["INBOX", "Sent", "Drafts", "Archive", "Spam", "Trash"];

export async function GET() {
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const opts = { token: session.token, tenantId: session.user.tenant_id };
  const folderRes = await mailforgeFetch<unknown>("/mail/folders", opts);

  if (folderRes.ok && folderRes.data) {
    const list = Array.isArray(folderRes.data)
      ? (folderRes.data as Record<string, unknown>[])
      : Array.isArray((folderRes.data as Record<string, unknown>).folders)
        ? ((folderRes.data as Record<string, unknown>).folders as Record<string, unknown>[])
        : null;
    if (list) {
      return ok({
        mailbox: {
          id: session.user.id,
          email: session.user.email,
          display_name: session.user.display_name,
        },
        folders: list.map((f, idx) => ({
          id: String(f.id ?? f.name ?? idx),
          name: String(f.name ?? "INBOX"),
          uid_validity: Number(f.uid_validity ?? 1000 + idx),
          uid_next: Number(f.uid_next ?? Number(f.total_count ?? 0) + 1),
          total_count: Number(f.total_count ?? f.total ?? 0),
          unread_count: Number(f.unread_count ?? f.unread ?? 0),
        })),
      });
    }
  }

  // Fallback to /mail/inbox when /mail/folders is not yet implemented on MailForge
  const inboxRes = await mailforgeFetch<unknown>("/mail/inbox?folder=INBOX&limit=50", opts);
  const msgs = Array.isArray(inboxRes.data)
    ? (inboxRes.data as Record<string, unknown>[])
    : Array.isArray((inboxRes.data as Record<string, unknown> | null)?.messages)
      ? ((inboxRes.data as Record<string, unknown>).messages as Record<string, unknown>[])
      : [];
  const unreadInbox = msgs.filter((m) => !(m.isRead ?? m.is_read)).length;

  return ok({
    mailbox: {
      id: session.user.id,
      email: session.user.email,
      display_name: session.user.display_name,
    },
    folders: STANDARD_FOLDERS.map((name, idx) => ({
      id: name,
      name,
      uid_validity: 1000 + idx,
      uid_next: name === "INBOX" ? msgs.length + 1 : 1,
      total_count: name === "INBOX" ? msgs.length : 0,
      unread_count: name === "INBOX" ? unreadInbox : 0,
    })),
  });
}
