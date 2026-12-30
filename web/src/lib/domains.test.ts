import test from "node:test";
import assert from "node:assert/strict";
import { isValidDomain, normalizeDomain } from "./domains.ts";

test("normalizes and validates FQDNs", () => {
  assert.equal(normalizeDomain("  Company.COM. "), "company.com");
  assert.equal(isValidDomain("company.com"), true);
  assert.equal(isValidDomain("mail.sub.company.co.uk"), true);
});

test("rejects invalid domain names", () => {
  assert.equal(isValidDomain("localhost"), false);
  assert.equal(isValidDomain("*.company.com"), false);
  assert.equal(isValidDomain("https://company.com"), false);
  assert.equal(isValidDomain("-bad.com"), false);
  assert.equal(isValidDomain(""), false);
});
