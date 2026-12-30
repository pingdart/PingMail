import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { createMailbox, listMailboxes } from "@/lib/mailboxes";
import { requireAdmin } from "@/lib/rbac";

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const domainId = url.searchParams.get("domain_id") || undefined;
  const search = url.searchParams.get("search") || undefined;
  const limit = Number(url.searchParams.get("limit") ?? "50");
  const offset = Number(url.searchParams.get("offset") ?? "0");

  try {
    const data = await listMailboxes({ domainId, search, limit, offset });
    return ok(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list mailboxes";
    return fail("MAILBOX_LIST_ERROR", message, 500);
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

  const domainId = typeof body.domain_id === "string" ? body.domain_id.trim() : "";
  const email = typeof body.email === "string" ? body.email : "";
  const displayName =
    typeof body.display_name === "string" ? body.display_name.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const quotaMb = typeof body.quota_mb === "number" ? body.quota_mb : undefined;

  if (!domainId || !email || !displayName || !password) {
    return fail(
      "VALIDATION_ERROR",
      "domain_id, email, display_name, and password are required.",
      400
    );
  }

  try {
    const mailbox = await createMailbox({
      domainId,
      email,
      displayName,
      password,
      quotaMb,
      actorId: auth.user.id,
    });
    return ok({ mailbox }, 201);
  } catch (err) {
    const code = err instanceof Error ? err.message : "MAILBOX_CREATE_ERROR";
    if (code === "WEAK_PASSWORD") {
      return fail("VALIDATION_ERROR", "Password must be at least 10 characters.", 400, [
        { field: "password", reason: "Minimum length is 10 characters." },
      ]);
    }
    if (code === "INVALID_LOCAL_PART" || code === "DOMAIN_MISMATCH") {
      return fail("VALIDATION_ERROR", "Invalid mailbox email address.", 400, [
        { field: "email", reason: code },
      ]);
    }
    if (code === "DOMAIN_NOT_FOUND") {
      return fail("NOT_FOUND", "Target domain not found.", 404);
    }
    if (code === "DOMAIN_SUSPENDED") {
      return fail("DOMAIN_SUSPENDED", "Cannot create mailbox on a suspended domain.", 409);
    }
    if (code === "MAILBOX_LIMIT_REACHED") {
      return fail("MAILBOX_LIMIT_REACHED", "Active license mailbox limit reached.", 403);
    }
    if (code === "MAILBOX_EXISTS") {
      return fail("MAILBOX_EXISTS", "A mailbox with this email already exists.", 409);
    }
    return fail("MAILBOX_CREATE_ERROR", code, 500);
  }
}
