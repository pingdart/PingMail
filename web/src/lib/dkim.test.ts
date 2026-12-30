import test from "node:test";
import assert from "node:assert/strict";
import {
  buildKeyAad,
  decryptPrivateKey,
  encryptPrivateKey,
  generateDkimKeypair,
} from "./dkim.ts";

test("requires DKIM_MASTER_KEY and binds AAD metadata to AES-256-GCM", () => {
  const prev = process.env.DKIM_MASTER_KEY;
  delete process.env.DKIM_MASTER_KEY;
  assert.throws(() => encryptPrivateKey("secret"), /DKIM_MASTER_KEY/);

  process.env.DKIM_MASTER_KEY = "test-master-key-at-least-16-chars";
  const aad = buildKeyAad("dom-1", "default", "rsa2048");
  const rsa = generateDkimKeypair("rsa2048", "default", "dom-1");
  assert.equal(rsa.algorithm, "rsa2048");
  assert.ok(rsa.dnsTxtValue.startsWith("v=DKIM1; k=rsa; p="));
  const rsaPem = decryptPrivateKey(rsa.encryptedPrivateKey, aad);
  assert.ok(rsaPem.includes("BEGIN PRIVATE KEY"));

  // Swapping AAD to another domain must fail GCM authentication.
  assert.throws(() =>
    decryptPrivateKey(rsa.encryptedPrivateKey, buildKeyAad("dom-2", "default", "rsa2048"))
  );

  const ed = generateDkimKeypair("ed25519", "ed1", "dom-1");
  assert.equal(ed.algorithm, "ed25519");
  assert.ok(ed.dnsTxtValue.startsWith("v=DKIM1; k=ed25519; p="));
  assert.equal(Buffer.from(ed.publicKeyBase64, "base64").length, 32);
  const edPem = decryptPrivateKey(ed.encryptedPrivateKey, buildKeyAad("dom-1", "ed1", "ed25519"));
  assert.ok(edPem.includes("BEGIN PRIVATE KEY"));

  if (prev === undefined) delete process.env.DKIM_MASTER_KEY;
  else process.env.DKIM_MASTER_KEY = prev;
});

test("rejects tampered ciphertext on decryptPrivateKey", () => {
  process.env.DKIM_MASTER_KEY = "test-master-key-at-least-16-chars";
  const enc = encryptPrivateKey("secret-pem");
  const parts = enc.split(":");
  const tampered = `${parts[0]}:${parts[1]}:AAAA`;
  assert.throws(() => decryptPrivateKey(tampered));
});
