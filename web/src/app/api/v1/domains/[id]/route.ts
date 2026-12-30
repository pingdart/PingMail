import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { deleteDomain, getDomainById, updateDomain } from "@/lib/domains";
import { requireAdmin } from "@/lib/rbac";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const domain = await getDomainById(id);
  if (!domain) {
    return fail("NOT_FOUND", "Domain not found.", 404);
  }
  return ok({ domain });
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
  const patch: Parameters<typeof updateDomain>[2] = {};

  if (typeof body.domain === "string" && body.domain.trim()) {
    patch.domain = body.domain.trim();
  }
  if (body.status === "pending_dns" || body.status === "ready" || body.status === "suspended") {
    patch.status = body.status;
  }
  if (body.dns_status === "verified") {
    patch.dns_status = "verified";
  }
  if (typeof body.is_default === "boolean") patch.is_default = body.is_default;
  if (typeof body.receiving_enabled === "boolean") {
    patch.receiving_enabled = body.receiving_enabled;
  }
  if (typeof body.dkim_enabled === "boolean") patch.dkim_enabled = body.dkim_enabled;
  if (typeof body.daily_send_limit === "number") {
    patch.daily_send_limit = body.daily_send_limit;
  }

  try {
    const updated = await updateDomain(id, auth.user.id, patch);
    if (!updated) {
      return fail("NOT_FOUND", "Domain not found.", 404);
    }
    return ok({ domain: updated });
  } catch (err) {
    return fail(
      "DOMAIN_UPDATE_ERROR",
      err instanceof Error ? err.message : "Failed to update domain.",
      400
    );
  }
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
  const result = await deleteDomain(id, auth.user.id);
  if (!result.deleted) {
    if (result.reason === "NOT_FOUND") {
      return fail("NOT_FOUND", "Domain not found.", 404);
    }
    if (result.reason === "DOMAIN_HAS_MAILBOXES") {
      return fail(
        "DOMAIN_HAS_MAILBOXES",
        "Cannot delete a domain that still has mailboxes.",
        409
      );
    }
    return fail("DOMAIN_DELETE_ERROR", "Unable to delete domain.", 500);
  }

  return ok({ deleted: true, id });
}
