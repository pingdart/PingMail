import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  if (!id) {
    return fail("VALIDATION_ERROR", "Session ID is required.", 400);
  }

  await getPool().query(
    `UPDATE mailbox_sessions
     SET revoked_at = CURRENT_TIMESTAMP
     WHERE id = ? AND mailbox_id = ? AND revoked_at IS NULL`,
    [id, auth.mailbox.id]
  );

  return ok({ revoked: true, id });
}
