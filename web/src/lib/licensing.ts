import crypto from "node:crypto";
import {
  FREE_ENTITLEMENTS,
  type LicenseEntitlements,
  type ProductEdition,
} from "./plans.ts";

export * from "./plans.ts";

export interface LicensePayload {
  license_id: string;
  product: string;
  edition: ProductEdition;
  installation_id: string;
  issued_at: number;
  expires_at: number | null;
  grace_period_days: number;
  entitlements: LicenseEntitlements;
}

export interface VerifiedLicenseState {
  valid: boolean;
  in_grace_period: boolean;
  edition: ProductEdition;
  entitlements: LicenseEntitlements;
  payload?: LicensePayload;
  reason?: string;
}

/**
 * Verifies an offline Ed25519-signed license token (`base64url(payload).base64url(sig)`).
 * Customer deployments hold only the verification public key.
 */
export function verifyOfflineLicenseToken(
  token: string,
  publicKeyPem: string,
  expectedInstallationId: string,
  nowUnix = Math.floor(Date.now() / 1000)
): VerifiedLicenseState {
  const parts = token.trim().split(".");
  if (parts.length !== 2) {
    return {
      valid: false,
      in_grace_period: false,
      edition: "free",
      entitlements: FREE_ENTITLEMENTS,
      reason: "Malformed license token format.",
    };
  }

  const [payloadB64, sigB64] = parts;
  const payloadBuf = Buffer.from(payloadB64, "base64url");
  const sigBuf = Buffer.from(sigB64, "base64url");

  let sigOk = false;
  try {
    sigOk = crypto.verify(null, payloadBuf, publicKeyPem, sigBuf);
  } catch {
    sigOk = false;
  }

  if (!sigOk) {
    return {
      valid: false,
      in_grace_period: false,
      edition: "free",
      entitlements: FREE_ENTITLEMENTS,
      reason: "Invalid Ed25519 license signature.",
    };
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(payloadBuf.toString("utf8")) as LicensePayload;
  } catch {
    return {
      valid: false,
      in_grace_period: false,
      edition: "free",
      entitlements: FREE_ENTITLEMENTS,
      reason: "Invalid license JSON payload.",
    };
  }

  if (payload.product !== "PingDart Mail") {
    return {
      valid: false,
      in_grace_period: false,
      edition: "free",
      entitlements: FREE_ENTITLEMENTS,
      reason: "License product mismatch.",
    };
  }

  if (payload.installation_id !== expectedInstallationId) {
    return {
      valid: false,
      in_grace_period: false,
      edition: "free",
      entitlements: FREE_ENTITLEMENTS,
      reason: "License installation_id mismatch.",
    };
  }

  const graceDays = Math.max(0, Number(payload.grace_period_days ?? 14));
  if (payload.expires_at !== null && nowUnix > payload.expires_at) {
    const graceEnd = payload.expires_at + graceDays * 86400;
    if (nowUnix <= graceEnd) {
      return {
        valid: true,
        in_grace_period: true,
        edition: payload.edition,
        entitlements: payload.entitlements,
        payload,
      };
    }
    return {
      valid: false,
      in_grace_period: false,
      edition: "free",
      entitlements: FREE_ENTITLEMENTS,
      reason: "License expired beyond 14-day offline grace period.",
    };
  }

  return {
    valid: true,
    in_grace_period: false,
    edition: payload.edition,
    entitlements: payload.entitlements,
    payload,
  };
}

function getLicenseSealKey(): Buffer {
  const secret =
    process.env.LICENSE_SEAL_KEY ||
    process.env.INTERNAL_API_SECRET ||
    process.env.SESSION_SECRET ||
    "pingmail-local-seal-fallback-key";
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Seals a verified Ed25519 license token with AES-256-GCM before storing in the database
 * so raw tokens cannot be decoded or extracted from database dumps.
 */
export function sealLicenseToken(token: string, installationId: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getLicenseSealKey(), iv);
  cipher.setAAD(Buffer.from(installationId, "utf8"));
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `sealed.v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}
