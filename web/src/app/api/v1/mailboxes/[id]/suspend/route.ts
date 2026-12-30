import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { updateMailbox } from "@/lib/mailboxes";
import { requireAdmin } from "@/lib/rbac";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const updated = await updateMailbox(id, auth.user.id, { status: "suspended" });
  if (!updated) return fail("NOT_FOUND", "Mailbox not found.", 404);
  return ok({ mailbox: updated });
}
