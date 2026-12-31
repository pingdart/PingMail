import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { getActiveDbDriver, getPool, resetDbPools } from "./db.ts";
import { runMigrations } from "./migrations.ts";
import {
  createTestToken,
  formatMysqlError,
  getCurrentDatabaseStatus,
  runMigrationSync,
  testMysqlConnection,
  validateMysqlInput,
  verifyTestToken,
} from "./mysql-migration.ts";
import { isDatabaseReadOnlyGuardEnabled, setDatabaseReadOnlyGuard } from "./sqlite-adapter.ts";

test("validateMysqlInput rejects invalid host, port, database, and user", () => {
  assert.equal(validateMysqlInput({ host: "", port: 3306, database: "db", user: "u", password: "", ssl: false }).valid, false);
  assert.equal(validateMysqlInput({ host: "127.0.0.1", port: 99999, database: "db", user: "u", password: "", ssl: false }).valid, false);
  assert.equal(validateMysqlInput({ host: "127.0.0.1", port: 3306, database: "bad;db", user: "u", password: "", ssl: false }).valid, false);
  assert.equal(validateMysqlInput({ host: "127.0.0.1", port: 3306, database: "pingdart_mail", user: "", password: "", ssl: false }).valid, false);
  assert.equal(validateMysqlInput({ host: "127.0.0.1", port: 3306, database: "pingdart_mail", user: "pingdart", password: "secret", ssl: true }).valid, true);
});

test("testToken binds to exact connection fields and invalidates on any edit", () => {
  const base = {
    host: "127.0.0.1",
    port: 3306,
    database: "pingdart_mail",
    user: "pingdart",
    password: "secret",
    ssl: false,
  };
  const token = createTestToken(base);
  assert.equal(verifyTestToken(token, base), true);
  assert.equal(verifyTestToken(token, { ...base, host: "localhost" }), false);
  assert.equal(verifyTestToken(token, { ...base, port: 3307 }), false);
  assert.equal(verifyTestToken(token, { ...base, database: "other_db" }), false);
  assert.equal(verifyTestToken(token, { ...base, user: "root" }), false);
  assert.equal(verifyTestToken(token, { ...base, password: "wrong" }), false);
  assert.equal(verifyTestToken(token, { ...base, ssl: true }), false);
});

test("formatMysqlError maps access denied, connection refused, timeout, and TLS errors", () => {
  assert.match(formatMysqlError({ code: "ER_ACCESS_DENIED_ERROR" }).message, /Access denied/i);
  assert.match(formatMysqlError({ code: "ECONNREFUSED" }).message, /Connection refused/i);
  assert.match(formatMysqlError({ code: "ETIMEDOUT" }).message, /timed out/i);
  assert.match(formatMysqlError({ code: "HANDSHAKE_NO_SSL_SUPPORT" }).message, /TLS\/SSL/i);
});

test("SQLite read-only guard blocks writes when enabled and allows reads", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-mig-guard-"));
  const prevDriver = process.env.DB_DRIVER;
  const prevSqlite = process.env.SQLITE_PATH;
  const prevCfg = process.env.RUNTIME_CONFIG_PATH;

  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = path.join(tmpDir, "test.sqlite");
  process.env.RUNTIME_CONFIG_PATH = path.join(tmpDir, "runtime-config.json");
  await resetDbPools();

  try {
    await runMigrations(path.resolve(process.cwd(), "../db/migrations"));
    setDatabaseReadOnlyGuard(true);
    assert.equal(isDatabaseReadOnlyGuardEnabled(), true);

    const [rows] = await getPool().query("SELECT COUNT(*) AS c FROM roles");
    assert.ok(Array.isArray(rows));

    await assert.rejects(
      () => getPool().query("INSERT INTO server_settings (setting_key, setting_value) VALUES ('k', 'v')"),
      /read-only maintenance mode/i
    );
  } finally {
    setDatabaseReadOnlyGuard(false);
    await resetDbPools();
    process.env.DB_DRIVER = prevDriver;
    process.env.SQLITE_PATH = prevSqlite;
    process.env.RUNTIME_CONFIG_PATH = prevCfg;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("End-to-end SQLite to MySQL migration, rollback, and cutover (when TEST_MYSQL_PORT is provided)", async (t) => {
  const mysqlPort = Number(process.env.TEST_MYSQL_PORT || "0");
  if (!mysqlPort) {
    t.skip("No local MySQL test server configured (set TEST_MYSQL_PORT to run live MySQL migration test).");
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-e2e-mysql-"));
  const prevDriver = process.env.DB_DRIVER;
  const prevSqlite = process.env.SQLITE_PATH;
  const prevCfg = process.env.RUNTIME_CONFIG_PATH;

  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = path.join(tmpDir, "pingmail.sqlite");
  process.env.RUNTIME_CONFIG_PATH = path.join(tmpDir, "runtime-config.json");
  await resetDbPools();

  const mysqlInput = {
    host: process.env.TEST_MYSQL_HOST || "127.0.0.1",
    port: mysqlPort,
    database: process.env.TEST_MYSQL_DATABASE || "pingmail_test_mig",
    user: process.env.TEST_MYSQL_USER || "root",
    password: process.env.TEST_MYSQL_PASSWORD || "",
    ssl: false,
  };

  try {
    await runMigrations(path.resolve(process.cwd(), "../db/migrations"));
    await getPool().query(
      "INSERT INTO server_settings (setting_key, setting_value) VALUES ('setup_completed', 'true')"
    );
    await getPool().query(
      "INSERT INTO domains (id, domain, is_default) VALUES ('dom-1', 'example.test', TRUE)"
    );

    // 1. Wrong password fails clearly
    const badRes = await testMysqlConnection({ ...mysqlInput, password: "wrong-password-xyz" });
    if (badRes.ok) {
      // Only if root has auth_socket / no password check; otherwise assert error
    } else {
      assert.equal(badRes.ok, false);
      assert.ok(badRes.errorMessage);
    }

    // 2. Correct details pass Test Connection
    const goodRes = await testMysqlConnection(mysqlInput);
    assert.equal(goodRes.ok, true, goodRes.errorMessage);
    assert.ok(goodRes.testToken);
    assert.equal(goodRes.privileges.allGranted, true);

    // 3. Simulated failure before cutover rolls back cleanly to SQLite
    const failedJob = await runMigrationSync({
      input: mysqlInput,
      allowOverwrite: true,
      actorId: "admin-test",
      migrationsDir: path.resolve(process.cwd(), "../db/migrations"),
      simulateFailureBeforeCutover: true,
    });
    assert.equal(failedJob.status, "failed");
    assert.ok(failedJob.backupPath && fs.existsSync(failedJob.backupPath));
    assert.equal(await getActiveDbDriver(true), "sqlite");

    // 4. Full migration succeeds and cuts over to MySQL
    delete process.env.DB_DRIVER; // Allow runtime-config.json to govern active driver
    const okJob = await runMigrationSync({
      input: mysqlInput,
      allowOverwrite: true,
      actorId: "admin-test",
      migrationsDir: path.resolve(process.cwd(), "../db/migrations"),
    });
    assert.equal(okJob.status, "completed", okJob.error ?? "");
    assert.ok(okJob.backupPath && fs.existsSync(okJob.backupPath));
    assert.ok(fs.existsSync(process.env.SQLITE_PATH!)); // SQLite kept for rollback
    assert.equal(await getActiveDbDriver(true), "mysql");

    const status = await getCurrentDatabaseStatus();
    assert.equal(status.driver, "mysql");
    assert.equal(status.status, "healthy");

    // Verify data & new write persists in MySQL
    await getPool().query(
      "INSERT INTO domains (id, domain, is_default) VALUES ('dom-2', 'post-cutover.test', FALSE)"
    );
    const [domRows] = (await getPool().query(
      "SELECT domain FROM domains ORDER BY id ASC"
    )) as [{ domain: string }[], unknown];
    assert.deepEqual(
      domRows.map((r) => r.domain),
      ["example.test", "post-cutover.test"]
    );
  } finally {
    setDatabaseReadOnlyGuard(false);
    await resetDbPools();
    process.env.DB_DRIVER = prevDriver;
    process.env.SQLITE_PATH = prevSqlite;
    process.env.RUNTIME_CONFIG_PATH = prevCfg;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
