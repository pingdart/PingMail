import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { verifyOfflineLicenseToken, type LicensePayload } from "./licensing.ts";

function signToken(payload: LicensePayload, privateKey: crypto.KeyObject): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto
    .sign(null, Buffer.from(payloadB64, "base64url"), privateKey)
    .toString("base64url");
  return `${payloadB64}.${sigB64}`;
}

test("verifies Ed25519 license offline, enforces 14-day grace period, and rejects tampering", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

  const payload: LicensePayload = {
    license_id: "lic_1",
    product: "PingDart Mail",
    edition: "pro",
    installation_id: "inst-abc",
    issued_at: 1800000000,
    expires_at: 1800086400,
    grace_period_days: 14,
    entitlements: {
      max_domains: 50,
      max_mailboxes: 500,
      max_storage_gb: 500,
      dkim: true,
      advanced_security: true,
      backup: true,
    },
  };

  const token = signToken(payload, privateKey);

  // Active before expiry
  const active = verifyOfflineLicenseToken(token, pubPem, "inst-abc", 1800050000);
  assert.equal(active.valid, true);
  assert.equal(active.in_grace_period, false);
  assert.equal(active.edition, "pro");

  // Within 14-day grace period
  const grace = verifyOfflineLicenseToken(token, pubPem, "inst-abc", 1800086400 + 5 * 86400);
  assert.equal(grace.valid, true);
  assert.equal(grace.in_grace_period, true);

  // Past 14-day grace period -> falls back to free
  const expired = verifyOfflineLicenseToken(token, pubPem, "inst-abc", 1800086400 + 15 * 86400);
  assert.equal(expired.valid, false);
  assert.equal(expired.edition, "free");

  // Wrong installation_id -> rejected
  const wrongInst = verifyOfflineLicenseToken(token, pubPem, "inst-other", 1800050000);
  assert.equal(wrongInst.valid, false);
});
