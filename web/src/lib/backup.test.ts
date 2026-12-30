import test from "node:test";
import assert from "node:assert/strict";
import { canSafelyRestoreSnapshot, createBackupManifest } from "./backup.ts";

test("blocks automatic snapshot restore when newer emails were accepted", () => {
  const manifest = createBackupManifest("bk-1", "2026-12-30T01:00:00Z");
  assert.equal(manifest.manifest_sha256.length, 64);

  const blocked = canSafelyRestoreSnapshot(manifest.created_at, "2026-12-30T01:05:00Z", false);
  assert.equal(blocked.allowed, false);

  const overridden = canSafelyRestoreSnapshot(manifest.created_at, "2026-12-30T01:05:00Z", true);
  assert.equal(overridden.allowed, true);

  const safe = canSafelyRestoreSnapshot(manifest.created_at, "2026-12-30T00:55:00Z", false);
  assert.equal(safe.allowed, true);
});
