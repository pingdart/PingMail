import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resetDbPools } from "./db.ts";
import { getSetupStatus } from "./setup-status.ts";
import { getSqliteDb } from "./sqlite-adapter.ts";

test("getSetupStatus: fresh empty SQLite DB reports dbReady=true, completed=false", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-setup-test-"));
  const dbPath = path.join(tmpDir, "empty.sqlite");
  const prevDriver = process.env.DB_DRIVER;
  const prevPath = process.env.SQLITE_PATH;
  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = dbPath;

  try {
    await resetDbPools();
    const status = await getSetupStatus();
    assert.equal(status.driver, "sqlite");
    assert.equal(status.dbReady, true);
    assert.equal(status.completed, false);
  } finally {
    await resetDbPools();
    if (prevDriver === undefined) delete process.env.DB_DRIVER;
    else process.env.DB_DRIVER = prevDriver;
    if (prevPath === undefined) delete process.env.SQLITE_PATH;
    else process.env.SQLITE_PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("getSetupStatus: completed SQLite DB reports completed=true via server_settings", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-setup-test-"));
  const dbPath = path.join(tmpDir, "done.sqlite");
  const prevDriver = process.env.DB_DRIVER;
  const prevPath = process.env.SQLITE_PATH;
  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = dbPath;

  try {
    await resetDbPools();
    const db = getSqliteDb();
    db.exec(`
      CREATE TABLE server_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);
      INSERT INTO server_settings (setting_key, setting_value) VALUES ('setup_completed', 'true');
    `);
    const status = await getSetupStatus();
    assert.equal(status.driver, "sqlite");
    assert.equal(status.dbReady, true);
    assert.equal(status.completed, true);
  } finally {
    await resetDbPools();
    if (prevDriver === undefined) delete process.env.DB_DRIVER;
    else process.env.DB_DRIVER = prevDriver;
    if (prevPath === undefined) delete process.env.SQLITE_PATH;
    else process.env.SQLITE_PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("getSetupStatus: SQLite DB with existing user reports completed=true even if setting row missing", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-setup-test-"));
  const dbPath = path.join(tmpDir, "user.sqlite");
  const prevDriver = process.env.DB_DRIVER;
  const prevPath = process.env.SQLITE_PATH;
  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = dbPath;

  try {
    await resetDbPools();
    const db = getSqliteDb();
    db.exec(`
      CREATE TABLE server_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL);
      INSERT INTO users (id, email) VALUES ('u1', 'admin@example.com');
    `);
    const status = await getSetupStatus();
    assert.equal(status.driver, "sqlite");
    assert.equal(status.dbReady, true);
    assert.equal(status.completed, true);
  } finally {
    await resetDbPools();
    if (prevDriver === undefined) delete process.env.DB_DRIVER;
    else process.env.DB_DRIVER = prevDriver;
    if (prevPath === undefined) delete process.env.SQLITE_PATH;
    else process.env.SQLITE_PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
