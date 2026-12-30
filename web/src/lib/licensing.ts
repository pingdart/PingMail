import crypto from "node:crypto";

export type ProductEdition = "free" | "basic" | "pro";

export interface LicenseEntitlements {
  max_domains: number;
  max_mailboxes: number;
  max_storage_gb: number;
  dkim: boolean;
  advanced_security: boolean;
  backup: boolean;
}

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

export const FREE_ENTITLEMENTS: LicenseEntitlements = {
  max_domains: 1,
  max_mailboxes: 10,
  max_storage_gb: 20,
  dkim: true,
  advanced_security: false,
  backup: false,
};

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
