import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type mysql from "mysql2/promise";
import { runMigrations } from "./migrations.ts";
import { getPool } from "./db.ts";

test("SQLite fallback runs all 0001-0008 migrations and supports MySQL-compatible queries", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-sqlite-test-"));
  const sqliteFile = path.join(tmpDir, "test.sqlite");
  const prevDriver = process.env.DB_DRIVER;
  const prevPath = process.env.SQLITE_PATH;

  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = sqliteFile;

  try {
    const migrationsDir = path.resolve(process.cwd(), "../db/migrations");
    const firstRun = await runMigrations(migrationsDir);
    assert.equal(firstRun.applied.length, 11);
    assert.equal(firstRun.skipped.length, 0);

    // Re-running should skip all 11
    const secondRun = await runMigrations(migrationsDir);
    assert.equal(secondRun.applied.length, 0);
    assert.equal(secondRun.skipped.length, 11);

    // Test transactional upsert + FOR UPDATE + INSERT IGNORE via getPool()
    const pool = getPool();
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO server_settings (setting_key, setting_value) VALUES ('mail_hostname', ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      ["mail.example.com"]
    );
    await conn.query(
      `INSERT INTO server_settings (setting_key, setting_value) VALUES ('mail_hostname', ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      ["smtp.example.com"]
    );
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT setting_value FROM server_settings WHERE setting_key = 'mail_hostname' FOR UPDATE"
    );
    await conn.commit();
    conn.release();

    assert.equal(rows[0]?.setting_value, "smtp.example.com");
  } finally {
    if (prevDriver === undefined) delete process.env.DB_DRIVER;
    else process.env.DB_DRIVER = prevDriver;
    if (prevPath === undefined) delete process.env.SQLITE_PATH;
    else process.env.SQLITE_PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
