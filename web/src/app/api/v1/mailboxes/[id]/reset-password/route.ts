import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { resetMailboxPassword } from "@/lib/mailboxes";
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

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const newPassword = typeof body.password === "string" ? body.password : "";
  if (newPassword.length < 10) {
    return fail("VALIDATION_ERROR", "Password must be at least 10 characters.", 400, [
      { field: "password", reason: "Minimum length is 10 characters." },
    ]);
  }

  const { id } = await context.params;
  const result = await resetMailboxPassword(id, newPassword, auth.user.id);
  if (!result.updated) {
    return fail("NOT_FOUND", "Mailbox not found.", 404);
  }

  return ok({ reset: true, mailbox_id: id });
}
