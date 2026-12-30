import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { sealLicenseToken, verifyOfflineLicenseToken } from "@/lib/licensing";

function getInstallationId(): string {
  return process.env.INSTALLATION_ID ?? "local-dev-installation";
}

async function processCallback(
  signedToken: string,
  nonce: string
): Promise<{ ok: true; edition: string } | { ok: false; reason: string; status: number }> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT setting_value FROM server_settings WHERE setting_key = 'license_checkout_nonce' LIMIT 1"
  );

  if (!rows[0]?.setting_value) {
    return { ok: false, reason: "No active checkout session found.", status: 400 };
  }

  let stored: { nonce: string; installationId: string; expiresAt: number };
  try {
    stored = JSON.parse(String(rows[0].setting_value)) as typeof stored;
  } catch {
    return { ok: false, reason: "Corrupt checkout nonce state.", status: 400 };
  }

  if (!nonce || stored.nonce !== nonce || Date.now() > stored.expiresAt) {
    return { ok: false, reason: "Invalid or expired checkout nonce.", status: 403 };
  }

  const publicKey = process.env.PINGDART_LICENSE_PUBLIC_KEY ?? "";
  if (!publicKey) {
    return {
      ok: false,
      reason: "PINGDART_LICENSE_PUBLIC_KEY is not configured on this server.",
      status: 500,
    };
  }

  const installationId = getInstallationId();
  const verified = verifyOfflineLicenseToken(signedToken, publicKey, installationId);
  if (!verified.valid || !verified.payload) {
    return { ok: false, reason: verified.reason ?? "Invalid license signature.", status: 403 };
  }

  // Consume nonce once so callback cannot be replayed
  await pool.query("DELETE FROM server_settings WHERE setting_key = 'license_checkout_nonce'");

  const p = verified.payload;
  const sealed = sealLicenseToken(signedToken, installationId);
  const expiresAt = p.expires_at ? new Date(p.expires_at * 1000) : null;

  await pool.query(
    `INSERT INTO licenses (id, license_key, installation_id, edition, status, max_domains, max_mailboxes, signed_token, expires_at, grace_period_days, last_verified_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON DUPLICATE KEY UPDATE
       edition = VALUES(edition),
       status = 'active',
       max_domains = VALUES(max_domains),
       max_mailboxes = VALUES(max_mailboxes),
       signed_token = VALUES(signed_token),
       expires_at = VALUES(expires_at),
       last_verified_at = CURRENT_TIMESTAMP`,
    [
      p.license_id,
      p.license_id,
      p.installation_id,
      p.edition,
      p.entitlements.max_domains,
      p.entitlements.max_mailboxes,
      sealed,
      expiresAt,
      p.grace_period_days,
    ]
  );

  await pool
    .query(
      "INSERT INTO license_audit_logs (id, license_id, action, details) VALUES (?, ?, 'license.activated.callback', ?)",
      [crypto.randomUUID(), p.license_id, JSON.stringify({ edition: p.edition })]
    )
    .catch(() => {});

  return { ok: true, edition: p.edition };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("signed_token") ?? url.searchParams.get("license_key") ?? "";
  const nonce = url.searchParams.get("nonce") ?? "";

  const result = await processCallback(token, nonce);
  const redirectUrl = new URL("/admin/license", url.origin);
  if (result.ok) {
    redirectUrl.searchParams.set("payment", "success");
    redirectUrl.searchParams.set("edition", result.edition);
  } else {
    redirectUrl.searchParams.set("payment", "failed");
    redirectUrl.searchParams.set("reason", result.reason);
  }
  return NextResponse.redirect(redirectUrl);
}

export async function POST(req: Request) {
  let body: { signed_token?: string; license_key?: string; nonce?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const token = body.signed_token ?? body.license_key ?? "";
  const nonce = body.nonce ?? "";
  const result = await processCallback(token, nonce);
  if (!result.ok) {
    return fail("LICENSE_CALLBACK_FAILED", result.reason, result.status);
  }
  return ok({ activated: true, edition: result.edition });
}
