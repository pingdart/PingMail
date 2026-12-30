import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  canonicalManifestPayload,
  isMigrationCompatible,
  verifyUpdateManifest,
  type UpdateManifest,
} from "./updates.ts";

test("verifies Ed25519 signed update manifest and rejects tampered or unpinned manifests", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

  const unsigned = {
    version: "0.2.0",
    min_compatible_version: "0.1.0",
    min_migration: "0001_initial_baseline",
    max_migration: "0005_updates",
    images: {
      web: "pingdart/web@sha256:" + "a".repeat(64),
      engine: "pingdart/mail-engine@sha256:" + "b".repeat(64),
    },
  };

  const sig = crypto
    .sign(null, Buffer.from(canonicalManifestPayload(unsigned), "utf8"), privateKey)
    .toString("base64");

  const validManifest: UpdateManifest = { ...unsigned, signature_b64: sig };
  assert.deepEqual(verifyUpdateManifest(validManifest, pubPem), { valid: true });

  // Tampered version fails signature verification.
  assert.equal(
    verifyUpdateManifest({ ...validManifest, version: "0.2.1" }, pubPem).valid,
    false
  );

  // Unpinned mutable :latest tag is rejected.
  assert.equal(
    verifyUpdateManifest(
      { ...validManifest, images: { web: "pingdart/web:latest" } },
      pubPem
    ).valid,
    false
  );
});

test("checks migration range compatibility", () => {
  assert.equal(
    isMigrationCompatible("0002_setup_and_sessions", "0001_initial_baseline", "0005_updates"),
    true
  );
  assert.equal(
    isMigrationCompatible("0006_future", "0001_initial_baseline", "0005_updates"),
    false
  );
});
