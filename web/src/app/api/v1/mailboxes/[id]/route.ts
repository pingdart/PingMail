import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { deleteMailbox, getMailboxById, updateMailbox } from "@/lib/mailboxes";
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
  return ok({ mailbox });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }

  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const { id } = await context.params;
  const patch: Parameters<typeof updateMailbox>[2] = {};
  if (typeof body.display_name === "string" && body.display_name.trim()) {
    patch.display_name = body.display_name;
  }
  if (typeof body.quota_mb === "number") {
    patch.quota_mb = body.quota_mb;
  }
  if (body.status === "active" || body.status === "suspended") {
    patch.status = body.status;
  }

  const updated = await updateMailbox(id, auth.user.id, patch);
  if (!updated) {
    return fail("NOT_FOUND", "Mailbox not found.", 404);
  }
  return ok({ mailbox: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }

  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const result = await deleteMailbox(id, auth.user.id);
  if (!result.deleted) {
    if (result.reason === "NOT_FOUND") {
      return fail("NOT_FOUND", "Mailbox not found.", 404);
    }
    if (result.reason === "MAILBOX_HAS_QUEUED_MAIL") {
      return fail(
        "MAILBOX_HAS_QUEUED_MAIL",
        "Cannot delete mailbox while queued or delivering messages remain.",
        409
      );
    }
    return fail("MAILBOX_DELETE_ERROR", "Unable to delete mailbox.", 500);
  }

  return ok({ deleted: true, id });
}
