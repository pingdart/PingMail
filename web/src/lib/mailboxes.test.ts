import test from "node:test";
import assert from "node:assert/strict";
import { buildMailboxEmail } from "./mailboxes.ts";

test("builds and normalizes valid mailbox email addresses", () => {
  assert.equal(buildMailboxEmail("Alice.Smith", "Company.COM"), "alice.smith@company.com");
  assert.equal(buildMailboxEmail("sales@company.com", "company.com"), "sales@company.com");
});

test("rejects invalid local parts and domain mismatches", () => {
  assert.throws(() => buildMailboxEmail("bad..name", "company.com"), /INVALID_LOCAL_PART/);
  assert.throws(() => buildMailboxEmail(".leadingdot", "company.com"), /INVALID_LOCAL_PART/);
  assert.throws(() => buildMailboxEmail("user@other.com", "company.com"), /DOMAIN_MISMATCH/);
});
