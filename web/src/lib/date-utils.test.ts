import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatLocalDateTime,
  formatLocalTime,
  formatMailListDate,
  parseUtcTimestamp,
} from "./date-utils.ts";

describe("date-utils timezone-aware UTC parsing", () => {
  it("parses SQLite bare UTC timestamp as UTC and formats in Asia/Kolkata (IST)", () => {
    // 14:31:54 UTC == 8:01:54 PM IST (+05:30)
    const parsed = parseUtcTimestamp("2026-12-30 14:31:54");
    assert.ok(parsed);
    assert.equal(parsed.toISOString(), "2026-12-30T14:31:54.000Z");

    const istTime = formatLocalTime("2026-12-30 14:31:54", "Asia/Kolkata");
    assert.match(istTime, /8:01:54\s*PM/i);

    const istDateTime = formatLocalDateTime("2026-12-30 14:31:54", "Asia/Kolkata");
    assert.match(istDateTime, /8:01:54\s*PM/i);
  });

  it("formats in other timezones without hardcoding +5:30", () => {
    const nyTime = formatLocalTime("2026-12-30 14:31:54", "America/New_York");
    assert.match(nyTime, /9:31:54\s*AM/i);
  });

  it("preserves explicit Z or timezone offsets", () => {
    const zDate = parseUtcTimestamp("2026-12-30T14:31:54Z");
    assert.equal(zDate?.toISOString(), "2026-12-30T14:31:54.000Z");

    const offsetDate = parseUtcTimestamp("2026-12-30T20:01:54+05:30");
    assert.equal(offsetDate?.toISOString(), "2026-12-30T14:31:54.000Z");
  });

  it("formats same-day mail list timestamps as local time and older days as month/day", () => {
    const now = new Date("2026-12-30T15:00:00Z");
    const sameDay = formatMailListDate("2026-12-30 14:31:54", "Asia/Kolkata", now);
    assert.match(sameDay, /8:01\s*PM/i);

    const prevDay = formatMailListDate("2026-12-29 14:31:54", "Asia/Kolkata", now);
    assert.match(prevDay, /Dec\s+29|29\s+Dec/i);
  });
});
