import test from "node:test";
import assert from "node:assert/strict";
import { checkRateLimit, resetRateLimitsForTest } from "./rate-limit.ts";

test("blocks requests after maxAttempts within window", () => {
  resetRateLimitsForTest();
  for (let i = 0; i < 3; i++) {
    const res = checkRateLimit("ip:1.2.3.4", 3, 60_000);
    assert.equal(res.allowed, true);
  }
  const blocked = checkRateLimit("ip:1.2.3.4", 3, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
});
