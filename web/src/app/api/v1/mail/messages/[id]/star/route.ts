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
  let isStarred = true;
  try {
    const body = (await req.json()) as { is_starred?: boolean };
    if (typeof body.is_starred === "boolean") isStarred = body.is_starred;
  } catch {
    // default true
  }

  await getPool().query(
    "UPDATE messages SET is_starred = ? WHERE id = ? AND mailbox_id = ?",
    [isStarred, id, auth.mailbox.id]
  );
  return ok({ id, is_starred: isStarred });
}
