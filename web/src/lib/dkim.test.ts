import test from "node:test";
import assert from "node:assert/strict";
import {
  decryptPrivateKey,
  encryptPrivateKey,
  generateDkimKeypair,
} from "./dkim.ts";

test("generates RSA-2048 and Ed25519 DKIM keys with encrypted private key at rest", () => {
  const rsa = generateDkimKeypair("rsa2048", "default");
  assert.equal(rsa.algorithm, "rsa2048");
  assert.ok(rsa.dnsTxtValue.startsWith("v=DKIM1; k=rsa; p="));
  assert.ok(rsa.publicKeyBase64.length > 200);
  const rsaPem = decryptPrivateKey(rsa.encryptedPrivateKey);
  assert.ok(rsaPem.includes("BEGIN PRIVATE KEY"));

  const ed = generateDkimKeypair("ed25519", "ed1");
  assert.equal(ed.algorithm, "ed25519");
  assert.ok(ed.dnsTxtValue.startsWith("v=DKIM1; k=ed25519; p="));
  assert.equal(Buffer.from(ed.publicKeyBase64, "base64").length, 32);
  const edPem = decryptPrivateKey(ed.encryptedPrivateKey);
  assert.ok(edPem.includes("BEGIN PRIVATE KEY"));
});

test("rejects tampered ciphertext on decryptPrivateKey", () => {
  const enc = encryptPrivateKey("secret-pem");
  const parts = enc.split(":");
  const tampered = `${parts[0]}:${parts[1]}:AAAA`;
  assert.throws(() => decryptPrivateKey(tampered));
});
