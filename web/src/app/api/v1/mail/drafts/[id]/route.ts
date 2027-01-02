import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

function normalizeRecipientList(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    return trimmed
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return undefined;
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const { id } = await context.params;
  if (!id || !/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
    return fail("VALIDATION_ERROR", "Invalid draft identifier.", 400);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const to = normalizeRecipientList(body.to ?? body.to_addrs);
  const cc = normalizeRecipientList(body.cc ?? body.cc_addrs);
  const bcc = normalizeRecipientList(body.bcc ?? body.bcc_addrs);
  const subject = typeof body.subject === "string" ? body.subject : undefined;
  const body_html =
    typeof body.body_html === "string"
      ? body.body_html
      : typeof body.html_body === "string"
        ? body.html_body
        : undefined;
  const body_text =
    typeof body.body_text === "string"
      ? body.body_text
      : typeof body.text_body === "string"
        ? body.text_body
        : undefined;

  if (
    to === undefined &&
    cc === undefined &&
    bcc === undefined &&
    subject === undefined &&
    body_html === undefined &&
    body_text === undefined
  ) {
    return fail("VALIDATION_ERROR", "At least one draft field must be provided.", 400);
  }

  const res = await mailforgeFetch<Record<string, unknown>>(
    `/mail/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      token: session.token,
      tenantId: session.user.tenant_id,
      body: { to, cc, bcc, subject, body_html, body_text },
    }
  );

  if (!res.ok) {
    if (res.status === 404) {
      return fail("NOT_FOUND", res.errorMessage ?? "Draft not found.", 404);
    }
    if (res.status === 403) {
      return fail("FORBIDDEN", res.errorMessage ?? "Access denied.", 403);
    }
    return fail("DRAFT_UPDATE_ERROR", res.errorMessage ?? "Failed to update draft.", res.status);
  }

  return ok(res.data ?? { id, status: "updated" });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const { id } = await context.params;
  if (!id || !/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
    return fail("VALIDATION_ERROR", "Invalid draft identifier.", 400);
  }

  const res = await mailforgeFetch<Record<string, unknown>>(
    `/mail/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      token: session.token,
      tenantId: session.user.tenant_id,
    }
  );

  if (!res.ok) {
    if (res.status === 404) {
      return fail("NOT_FOUND", res.errorMessage ?? "Draft not found.", 404);
    }
    if (res.status === 403) {
      return fail("FORBIDDEN", res.errorMessage ?? "Access denied.", 403);
    }
    return fail("DRAFT_DELETE_ERROR", res.errorMessage ?? "Failed to delete draft.", res.status);
  }

  return ok({ deleted: true, id });
}
