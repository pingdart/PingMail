import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import {
  BASIC_ENTITLEMENTS,
  ENTERPRISE_ENTITLEMENTS,
  FREE_ENTITLEMENTS,
  sealLicenseToken,
  verifyOfflineLicenseToken,
} from "@/lib/licensing";
import { requireAdmin } from "@/lib/rbac";

function getInstallationId(): string {
  return process.env.INSTALLATION_ID ?? "local-dev-installation";
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, license_key, edition, status, max_domains, max_mailboxes, expires_at, grace_period_days, last_verified_at
     FROM licenses
     WHERE status = 'active'
       AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
     ORDER BY updated_at DESC
     LIMIT 1`
  );

  const [trialRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM license_audit_logs WHERE action = 'trial.started' LIMIT 1"
  );

  const row = rows[0];
  return ok({
    installation_id: getInstallationId(),
    trial_used: trialRows.length > 0,
    license: row ?? {
      edition: "free",
      status: "active",
      ...FREE_ENTITLEMENTS,
    },
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: {
    signed_token?: string;
    action?: "activate" | "deactivate" | "start_trial";
    edition?: "basic" | "pro";
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const pool = getPool();
  if (body.action === "start_trial") {
    const trialEdition = body.edition === "pro" ? "pro" : "basic";
    const [usedRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT id FROM license_audit_logs WHERE action = 'trial.started' LIMIT 1"
    );
    if (usedRows.length > 0) {
      return fail(
        "TRIAL_ALREADY_USED",
        "The 7-day free trial has already been used on this installation.",
        409
      );
    }

    const ent = trialEdition === "pro" ? ENTERPRISE_ENTITLEMENTS : BASIC_ENTITLEMENTS;
    const trialId = crypto.randomUUID();
    const trialKey = `TRIAL-${trialEdition.toUpperCase()}-${trialId.slice(0, 8)}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await pool.query("UPDATE licenses SET status = 'expired' WHERE status = 'active'");
    await pool.query(
      `INSERT INTO licenses
        (id, license_key, installation_id, edition, status, max_domains, max_mailboxes, expires_at, grace_period_days, last_verified_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, 0, CURRENT_TIMESTAMP)`,
      [
        trialId,
        trialKey,
        getInstallationId(),
        trialEdition,
        ent.max_domains,
        ent.max_mailboxes,
        expiresAt,
      ]
    );
    await pool.query(
      "INSERT INTO license_audit_logs (id, license_id, action, details) VALUES (?, ?, 'trial.started', ?)",
      [
        crypto.randomUUID(),
        trialId,
        JSON.stringify({ edition: trialEdition, expires_at: expiresAt.toISOString(), actor_id: auth.user.id }),
      ]
    );
    return ok({ edition: trialEdition, trial: true, expires_at: expiresAt.toISOString() }, 201);
  }

  if (body.action === "deactivate") {
    await pool.query("UPDATE licenses SET status = 'revoked' WHERE status = 'active'");
    await pool.query(
      "INSERT INTO license_audit_logs (id, action, details) VALUES (?, 'license.deactivated', ?)",
      [crypto.randomUUID(), JSON.stringify({ actor_id: auth.user.id })]
    );
    return ok({ edition: "free", entitlements: FREE_ENTITLEMENTS });
  }

  const token = body.signed_token ?? "";
  const publicKey = process.env.PINGDART_LICENSE_PUBLIC_KEY ?? "";
  if (!token || !publicKey) {
    return fail(
      "LICENSE_CONFIG_ERROR",
      "Signed license token and PINGDART_LICENSE_PUBLIC_KEY are required.",
      400
    );
  }

  const verified = verifyOfflineLicenseToken(token, publicKey, getInstallationId());
  if (!verified.valid || !verified.payload) {
    return fail("INVALID_LICENSE", verified.reason ?? "License verification failed.", 400);
  }

  const p = verified.payload;
  const sealed = sealLicenseToken(token, getInstallationId());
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

  await pool.query(
    "INSERT INTO license_audit_logs (id, license_id, action, details) VALUES (?, ?, 'license.activated', ?)",
    [crypto.randomUUID(), p.license_id, JSON.stringify({ edition: p.edition, actor_id: auth.user.id })]
  );

  return ok({
    edition: verified.edition,
    in_grace_period: verified.in_grace_period,
    entitlements: verified.entitlements,
  });
}
