import test from "node:test";
import assert from "node:assert/strict";
import {
  validateDkimRecords,
  validateDmarcRecords,
  validateMxRecords,
  validateSpfRecords,
} from "./dns-diagnostics.ts";

test("detects multiple SPF records as failed (RFC 7208)", () => {
  const res = validateSpfRecords(["v=spf1 mx ~all", "v=spf1 include:other.com ~all"]);
  assert.equal(res.status, "failed");
  assert.match(res.message, /Multiple SPF records/);
});

test("validates valid SPF, DMARC, DKIM, and MX records", () => {
  assert.equal(validateSpfRecords(["v=spf1 mx ~all"]).status, "passed");
  assert.equal(validateDmarcRecords(["v=DMARC1; p=quarantine"]).status, "passed");
  assert.equal(
    validateDkimRecords(["v=DKIM1; k=rsa; p=PUBKEY123"], "PUBKEY123", "default").status,
    "passed"
  );
  assert.equal(
    validateMxRecords([{ exchange: "mail.company.com", priority: 10 }], "mail.company.com").status,
    "passed"
  );
});
