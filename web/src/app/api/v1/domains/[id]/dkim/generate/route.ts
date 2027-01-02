import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  let algorithm = "rsa2048";
  try {
    const body = (await req.json()) as Record<string, unknown>;
    if (body.algorithm === "ed25519") algorithm = "ed25519";
  } catch {
    // Default to rsa2048
  }

  const { id } = await context.params;
  const res = await mailforgeFetch<Record<string, unknown>>(
    `/domains/${encodeURIComponent(id)}/dkim/generate`,
    {
      method: "POST",
      token: session.token,
      tenantId: session.user.tenant_id,
      body: { algorithm },
    }
  );

  if (!res.ok) {
    return fail("DKIM_GENERATE_ERROR", res.errorMessage ?? "Failed to generate DKIM key.", res.status);
  }
  return ok({ key: res.data?.key ?? res.data }, 201);
}
