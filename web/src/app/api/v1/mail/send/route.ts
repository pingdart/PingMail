import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getMailforgeMailSession, mailforgeFetch } from "@/lib/mailforge-client";

function parseList(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  if (typeof val === "string") return val.split(",").map((x) => x.trim()).filter(Boolean);
  return [];
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const session = await getMailforgeMailSession();
  if (!session) return fail("UNAUTHORIZED", "Mailbox session required.", 401);

  const contentType = req.headers.get("content-type") ?? "";
  let to: string[] = [];
  let cc: string[] = [];
  let bcc: string[] = [];
  let subject = "";
  let bodyText = "";
  let bodyHtml = "";
  let inReplyTo = "";

  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    to = parseList(form.get("to") ?? form.getAll("to"));
    cc = parseList(form.get("cc") ?? form.getAll("cc"));
    bcc = parseList(form.get("bcc") ?? form.getAll("bcc"));
    subject = String(form.get("subject") ?? "").trim();
    bodyText = String(form.get("body_text") ?? "");
    bodyHtml = String(form.get("body_html") ?? "");
    inReplyTo = String(form.get("in_reply_to") ?? "");
  } else {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    to = parseList(body.to);
    cc = parseList(body.cc);
    bcc = parseList(body.bcc);
    subject = typeof body.subject === "string" ? body.subject.trim() : "";
    bodyText = typeof body.body_text === "string" ? body.body_text : "";
    bodyHtml = typeof body.body_html === "string" ? body.body_html : "";
    inReplyTo = typeof body.in_reply_to === "string" ? body.in_reply_to : "";
  }

  if (to.length === 0) {
    return fail("VALIDATION_ERROR", "At least one recipient is required.", 400);
  }

  const res = await mailforgeFetch<Record<string, unknown>>("/smtp/send", {
    method: "POST",
    token: session.token,
    tenantId: session.user.tenant_id,
    body: {
      from: session.user.email,
      to,
      cc,
      bcc,
      subject: subject || "(No subject)",
      text: bodyText || undefined,
      html: bodyHtml || undefined,
      ...(inReplyTo ? { inReplyTo } : {}),
    },
  });

  if (!res.ok) {
    return fail("SEND_FAILED", res.errorMessage ?? "MailForge SMTP send failed.", res.status);
  }

  const data = (res.data ?? {}) as Record<string, unknown>;
  return ok(
    {
      message_id: String(data.message_id ?? data.id ?? ""),
      trace_id: String(data.trace_id ?? data.message_id ?? "mailforge"),
      delivery_engine: "mailforge",
      queued_recipients: to.length + cc.length + bcc.length,
      local_delivered: 0,
      queued_external: to.length + cc.length + bcc.length,
      attachments_count: 0,
    },
    202
  );
}
