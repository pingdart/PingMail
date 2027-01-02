import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeAdminSession, mailforgeFetch } from "@/lib/mailforge-client";

export async function GET(req: Request) {
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  const opts = { token: session.token, tenantId: session.user.tenant_id };
  const url = new URL(req.url);
  const status = url.searchParams.get("status") ?? "all";
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  const [queuesRes, dlqRes, bouncesRes] = await Promise.all([
    mailforgeFetch<Record<string, unknown>>("/analytics/queues", opts),
    mailforgeFetch<unknown>("/dead-letter", opts),
    mailforgeFetch<unknown>("/bounces", opts),
  ]);

  const dlqItems = Array.isArray(dlqRes.data)
    ? (dlqRes.data as Record<string, unknown>[])
    : Array.isArray((dlqRes.data as Record<string, unknown> | null)?.items)
      ? ((dlqRes.data as Record<string, unknown>).items as Record<string, unknown>[])
      : [];
  const bounceItems = Array.isArray(bouncesRes.data)
    ? (bouncesRes.data as Record<string, unknown>[])
    : Array.isArray((bouncesRes.data as Record<string, unknown> | null)?.items)
      ? ((bouncesRes.data as Record<string, unknown>).items as Record<string, unknown>[])
      : [];

  const merged: Record<string, unknown>[] = [
    ...dlqItems.map((r) => ({ ...r, status: String(r.status ?? "dlq") })),
    ...bounceItems.map((r) => ({ ...r, status: String(r.status ?? "failed") })),
  ];
  let items = merged.map((r, idx) => ({
    id: String(r.id ?? idx),
    message_id: String(r.message_id ?? r.id ?? ""),
    recipient: String(r.recipient ?? r.to ?? ""),
    trace_id: String(r.trace_id ?? r.id ?? ""),
    delivery_engine: "mailforge",
    status: String(r.status ?? "pending"),
    attempt_count: Number(r.attempts ?? r.attempt_count ?? 1),
    max_attempts: Number(r.max_attempts ?? 8),
    next_attempt_at: String(r.next_attempt_at ?? new Date().toISOString()),
    last_error: r.last_error ? String(r.last_error) : r.reason ? String(r.reason) : null,
    created_at: String(r.created_at ?? new Date().toISOString()),
    updated_at: String(r.updated_at ?? r.created_at ?? new Date().toISOString()),
  }));

  if (status !== "all") {
    items = items.filter((it) => it.status === status);
  }
  if (q) {
    items = items.filter(
      (it) =>
        it.recipient.toLowerCase().includes(q) ||
        it.trace_id.toLowerCase().includes(q) ||
        it.message_id.toLowerCase().includes(q)
    );
  }

  const qData = (queuesRes.data ?? {}) as Record<string, unknown>;
  return ok({
    items,
    counts: {
      total: Number(qData.total ?? items.length),
      pending: Number(qData.pending ?? 0),
      delivering: Number(qData.delivering ?? 0),
      delivered: Number(qData.delivered ?? qData.delivered_total ?? 0),
      failed: Number(qData.failed ?? bounceItems.length),
      dlq: Number(qData.dlq ?? dlqItems.length),
    },
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeAdminSession();
  if (!session) return fail("UNAUTHORIZED", "Authentication required.", 401);

  let body: { id?: string; action?: "retry" | "cancel" };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Invalid JSON.", 400);
  }
  if (!body.id || (body.action !== "retry" && body.action !== "cancel")) {
    return fail("VALIDATION_ERROR", "id and action (retry|cancel) are required.", 400);
  }

  if (body.action === "retry") {
    const res = await mailforgeFetch("/dead-letter/retry", {
      method: "POST",
      token: session.token,
      tenantId: session.user.tenant_id,
      body: { id: body.id, ids: [body.id] },
    });
    if (!res.ok) return fail("QUEUE_RETRY_FAILED", res.errorMessage ?? "Retry failed.", res.status);
  }
  return ok({ id: body.id, action: body.action });
}
