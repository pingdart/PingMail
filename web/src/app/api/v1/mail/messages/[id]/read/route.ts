import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  let isRead = true;
  try {
    const body = (await req.json()) as { is_read?: boolean };
    if (typeof body.is_read === "boolean") isRead = body.is_read;
  } catch {
    // default true
  }

  await getPool().query(
    "UPDATE messages SET is_read = ? WHERE id = ? AND mailbox_id = ?",
    [isRead, id, auth.mailbox.id]
  );
  return ok({ id, is_read: isRead });
}
