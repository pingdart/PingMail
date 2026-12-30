import { fail, ok } from "@/lib/api-response";
import { getMailboxById } from "@/lib/mailboxes";
import { requireAdmin } from "@/lib/rbac";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const mailbox = await getMailboxById(id);
  if (!mailbox) {
    return fail("NOT_FOUND", "Mailbox not found.", 404);
  }

  const quotaBytes = mailbox.quota_mb * 1024 * 1024;
  const usagePercent =
    quotaBytes > 0 ? Math.min(100, Math.round((mailbox.used_bytes / quotaBytes) * 1000) / 10) : 0;

  return ok({
    mailbox_id: mailbox.id,
    email: mailbox.email,
    used_bytes: mailbox.used_bytes,
    quota_mb: mailbox.quota_mb,
    quota_bytes: quotaBytes,
    usage_percent: usagePercent,
    message_count: mailbox.message_count,
    quota_exceeded: mailbox.used_bytes >= quotaBytes,
    last_login_at: mailbox.last_login_at,
  });
}
