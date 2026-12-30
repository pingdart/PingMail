import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { assertForwardOnly, computeChecksum, loadMigrationFiles } from "./migrations.ts";

test("rejects destructive DROP TABLE and DROP DATABASE statements", () => {
  assert.throws(
    () => assertForwardOnly("DROP TABLE users;", "bad.sql"),
    /Destructive DROP statement rejected/
  );
  assert.throws(
    () => assertForwardOnly("DROP DATABASE pingdart_mail;", "bad2.sql"),
    /Destructive DROP statement rejected/
  );
});

test("allows comments mentioning DROP TABLE and loads baseline migrations", async () => {
  assert.doesNotThrow(() =>
    assertForwardOnly("-- Never run DROP TABLE\nCREATE TABLE IF NOT EXISTS t (id INT);", "ok.sql")
  );

  const dir = path.resolve(process.cwd(), "../db/migrations");
  const files = await loadMigrationFiles(dir);
  assert.ok(files.length >= 2);
  assert.equal(files[0].version, "0001_initial_baseline");
  assert.equal(files[1].version, "0002_setup_and_sessions");
  assert.equal(files[0].checksum, computeChecksum(files[0].sql));
});
