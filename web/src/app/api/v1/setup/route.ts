import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeApiBaseUrl, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET() {
  const [health, bootstrap] = await Promise.all([
    mailforgeFetch("/health", { isRoot: true, timeoutMs: 2500 }),
    mailforgeFetch<Record<string, unknown>>("/system/bootstrap-status", { timeoutMs: 2500 }),
  ]);

  const initialized = bootstrap.ok
    ? Boolean(bootstrap.data?.initialized ?? bootstrap.data?.setup_completed ?? true)
    : true;

  return ok({
    setup_completed: initialized,
    db_ready: health.ok,
    database_engine: "mailforge",
    mailforge_url: getMailforgeApiBaseUrl(),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const res = await mailforgeFetch<Record<string, unknown>>("/system/bootstrap", {
    method: "POST",
    body,
    timeoutMs: 10000,
  });

  if (!res.ok) {
    if (res.status === 409) {
      return fail(
        "SETUP_LOCKED",
        res.errorMessage ?? "Installation has already been completed and is locked.",
        409
      );
    }
    return fail("SETUP_FAILED", res.errorMessage ?? "MailForge bootstrap failed.", res.status);
  }

  return ok(res.data ?? { setup_completed: true }, 201);
}
