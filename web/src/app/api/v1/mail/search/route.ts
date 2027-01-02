import { fail, ok } from "@/lib/api-response";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(req: Request) {
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  const res = await mailforgeFetch<unknown>(
    `/mail/search?q=${encodeURIComponent(q)}`,
    {
      token: session.token,
      tenantId: session.user.tenant_id,
    }
  );
  if (!res.ok) {
    return fail("SEARCH_FAILED", res.errorMessage ?? "Search failed.", res.status);
  }

  const messages = Array.isArray(res.data)
    ? res.data
    : Array.isArray((res.data as Record<string, unknown> | null)?.messages)
      ? ((res.data as Record<string, unknown>).messages as unknown[])
      : [];

  return ok({ messages, total: messages.length });
}
