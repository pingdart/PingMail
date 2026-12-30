import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { verifyDomainOwnership } from "@/lib/dns-diagnostics";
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
  const result = await verifyDomainOwnership(id, auth.user.id);
  if (!result) {
    return fail("NOT_FOUND", "Domain not found.", 404);
  }

  return ok(result);
}
