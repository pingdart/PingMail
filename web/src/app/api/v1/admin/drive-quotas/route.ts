import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import {
  listAdminDriveQuotas,
  parseDriveQuotaToBytes,
  setDefaultDriveQuotaBytes,
} from "@/lib/drive-quota";
import { requireAdmin } from "@/lib/rbac";

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const search = url.searchParams.get("search") ?? "";
  const sortParam = url.searchParams.get("sort");
  const sortBy =
    sortParam === "usage_desc" || sortParam === "usage_asc" ? sortParam : "email_asc";

  const data = await listAdminDriveQuotas({ search, sortBy });
  return ok(data);
}

export async function PUT(req: Request) {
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

  const parsed = parseDriveQuotaToBytes(body.value, body.unit);
  if (!parsed.bytes) {
    return fail("VALIDATION_ERROR", parsed.error ?? "Invalid Drive quota value.", 400);
  }

  const savedBytes = await setDefaultDriveQuotaBytes(parsed.bytes, auth.user.id);
  return ok({ default_quota_bytes: savedBytes });
}
