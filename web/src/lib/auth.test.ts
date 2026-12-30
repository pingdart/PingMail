import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, hashSessionToken } from "./crypto.ts";

test("hashes and verifies passwords with Argon2id", async () => {
  const hash = await hashPassword("correct-horse-battery-staple");
  assert.ok(hash.startsWith("$argon2id$"));
  assert.equal(await verifyPassword(hash, "correct-horse-battery-staple"), true);
  assert.equal(await verifyPassword(hash, "wrong-password"), false);
});

test("hashes session tokens deterministically to 64-char SHA-256 hex", () => {
  const digest = hashSessionToken("sample-token");
  assert.equal(digest.length, 64);
  assert.equal(digest, hashSessionToken("sample-token"));
  assert.notEqual(digest, hashSessionToken("other-token"));
});
