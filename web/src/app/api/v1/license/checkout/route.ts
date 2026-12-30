import crypto from "node:crypto";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { PLAN_CATALOG } from "@/lib/plans";
import { requireAdmin } from "@/lib/rbac";

function getInstallationId(): string {
  return process.env.INSTALLATION_ID ?? "local-dev-installation";
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: { edition?: string; currency?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const edition = body.edition === "pro" ? "pro" : body.edition === "basic" ? "basic" : null;
  if (!edition) {
    return fail("VALIDATION_ERROR", "Paid edition (basic or pro) is required.", 400);
  }

  const currency = body.currency === "USD" ? "USD" : "INR";
  const plan = PLAN_CATALOG.find((p) => p.edition === edition);
  if (!plan) {
    return fail("NOT_FOUND", "Plan not found.", 404);
  }

  const amount = currency === "USD" ? plan.price_usd : plan.price_inr;
  const nonce = crypto.randomBytes(32).toString("hex");
  const installationId = getInstallationId();
  const expiresAt = Date.now() + 15 * 60 * 1000;

  await getPool().query(
    `INSERT INTO server_settings (setting_key, setting_value) VALUES ('license_checkout_nonce', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [JSON.stringify({ nonce, edition, installationId, expiresAt, actorId: auth.user.id })]
  );

  const reqUrl = new URL(req.url);
  const callbackUrl = `${reqUrl.origin}/api/v1/license/callback`;
  const payBase = process.env.PINGDART_PAY_URL ?? "http://pingdart.com/out/pay";

  const target = new URL(payBase);
  target.searchParams.set("product", "pingmail");
  target.searchParams.set("edition", edition === "pro" ? "enterprise" : "basic");
  target.searchParams.set("currency", currency);
  target.searchParams.set("amount", String(amount));
  target.searchParams.set("installation_id", installationId);
  target.searchParams.set("nonce", nonce);
  target.searchParams.set("callback_url", callbackUrl);

  return ok({ checkout_url: target.toString(), nonce });
}
