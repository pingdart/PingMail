import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { createOrRotateDkimKey, type DkimAlgorithm } from "@/lib/dkim";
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

  let algorithm: DkimAlgorithm = "rsa2048";
  try {
    const body = (await req.json()) as Record<string, unknown>;
    if (body.algorithm === "ed25519") algorithm = "ed25519";
  } catch {
    // Default to rsa2048 when body is omitted
  }

  const { id } = await context.params;
  try {
    const key = await createOrRotateDkimKey({
      domainId: id,
      actorId: auth.user.id,
      algorithm,
      rotate: false,
    });
    return ok({ key }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "DKIM_ERROR";
    if (msg === "DOMAIN_NOT_FOUND") {
      return fail("NOT_FOUND", "Domain not found.", 404);
    }
    return fail("DKIM_GENERATE_ERROR", msg, 500);
  }
}
