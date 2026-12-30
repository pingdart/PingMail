import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { createDomain, listDomains } from "@/lib/domains";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  try {
    const domains = await listDomains();
    return ok({ domains });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list domains";
    return fail("DOMAIN_LIST_ERROR", message, 500);
  }
}

export async function POST(req: Request) {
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

  const domain = typeof body.domain === "string" ? body.domain : "";
  const isDefault = typeof body.is_default === "boolean" ? body.is_default : undefined;
  const dailySendLimit =
    typeof body.daily_send_limit === "number" ? body.daily_send_limit : undefined;

  try {
    const created = await createDomain({
      domain,
      actorId: auth.user.id,
      isDefault,
      dailySendLimit,
    });
    return ok({ domain: created }, 201);
  } catch (err) {
    const code = err instanceof Error ? err.message : "DOMAIN_CREATE_ERROR";
    if (code === "INVALID_DOMAIN") {
      return fail("VALIDATION_ERROR", "Invalid domain name.", 400, [
        { field: "domain", reason: "Must be a valid FQDN (e.g. company.com)." },
      ]);
    }
    if (code === "DOMAIN_EXISTS") {
      return fail("DOMAIN_EXISTS", "This domain is already configured.", 409);
    }
    if (code === "DOMAIN_LIMIT_REACHED") {
      return fail(
        "DOMAIN_LIMIT_REACHED",
        "Active license domain limit reached.",
        403
      );
    }
    return fail("DOMAIN_CREATE_ERROR", code, 500);
  }
}
