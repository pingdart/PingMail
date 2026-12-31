import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type mysql from "mysql2/promise";
import { getPool, resetDbPools } from "./db.ts";
import {
  computeDriveQuotaStatus,
  DEFAULT_DRIVE_QUOTA_BYTES,
  getDefaultDriveQuotaBytes,
  getMailboxDriveQuotaStatus,
  parseDriveQuotaToBytes,
  runWithDriveQuotaCheck,
  setDefaultDriveQuotaBytes,
  updateMailboxDriveQuota,
} from "./drive-quota.ts";
import { runMigrations } from "./migrations.ts";

test("Drive quota unit parsing and status thresholds", () => {
  assert.equal(parseDriveQuotaToBytes(100, "MB").bytes, 100 * 1024 * 1024);
  assert.equal(parseDriveQuotaToBytes(2, "GB").bytes, 2 * 1024 * 1024 * 1024);
  assert.ok(parseDriveQuotaToBytes(0, "MB").error);
  assert.ok(parseDriveQuotaToBytes(-5, "GB").error);
  assert.ok(parseDriveQuotaToBytes(0.5, "MB").error);

  const normal = computeDriveQuotaStatus(500 * 1024, 1024 * 1024);
  assert.equal(normal.level, "normal");
  assert.equal(normal.can_upload, true);

  const warning = computeDriveQuotaStatus(850 * 1024, 1024 * 1024);
  assert.equal(warning.level, "warning");
  assert.equal(warning.can_upload, true);
  assert.ok(warning.warning_message?.includes("warning"));

  const critical = computeDriveQuotaStatus(950 * 1024, 1024 * 1024);
  assert.equal(critical.level, "critical");
  assert.equal(critical.can_upload, true);
  assert.ok(critical.warning_message?.includes("almost full"));

  const full = computeDriveQuotaStatus(1024 * 1024, 1024 * 1024);
  assert.equal(full.level, "full");
  assert.equal(full.can_upload, false);
  assert.ok(full.warning_message?.includes("Storage full"));
});

test("Drive quota enforcement, trash/version counting, audit logs, and race protection on SQLite", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pingmail-drive-quota-"));
  const sqlitePath = path.join(tmpDir, "test.db");

  process.env.DB_DRIVER = "sqlite";
  process.env.SQLITE_PATH = sqlitePath;
  await resetDbPools();

  try {
    const migrationsDir = path.resolve(process.cwd(), "../db/migrations");
    await runMigrations(migrationsDir);

    const pool = getPool();
    const domainId = crypto.randomUUID();
    const mailboxId = crypto.randomUUID();
    const recipientId = crypto.randomUUID();

    await pool.query(
      "INSERT INTO domains (id, domain, status, dns_status, is_default) VALUES (?, 'example.com', 'ready', 'verified', TRUE)",
      [domainId]
    );
    await pool.query(
      "INSERT INTO mailboxes (id, domain_id, email, display_name, password_hash, quota_mb, status) VALUES (?, ?, 'alice@example.com', 'Alice', 'hash', 5120, 'active')",
      [mailboxId, domainId]
    );
    await pool.query(
      "INSERT INTO mailboxes (id, domain_id, email, display_name, password_hash, quota_mb, status) VALUES (?, ?, 'bob@example.com', 'Bob', 'hash', 5120, 'active')",
      [recipientId, domainId]
    );

    // Default allocation for existing/new users is 1 GB
    const initial = await getMailboxDriveQuotaStatus(mailboxId);
    assert.equal(initial.allocated_bytes, DEFAULT_DRIVE_QUOTA_BYTES);
    assert.equal(initial.used_bytes, 0);

    // Admin updates default allocation
    await setDefaultDriveQuotaBytes(500 * 1024 * 1024, "admin-1");
    assert.equal(await getDefaultDriveQuotaBytes(), 500 * 1024 * 1024);

    // Admin sets Alice's Drive quota to 2 MB
    const twoMb = 2 * 1024 * 1024;
    const setRes = await updateMailboxDriveQuota({
      mailboxId,
      newQuotaBytes: twoMb,
      actorId: "admin-1",
    });
    assert.equal(setRes.updated, true);

    // Upload 1.2 MB within quota
    const file1Id = crypto.randomUUID();
    const size1 = Math.round(1.2 * 1024 * 1024);
    const up1 = await runWithDriveQuotaCheck(mailboxId, size1, async (conn) => {
      await conn.query(
        "INSERT INTO workspace_drive_files (id, domain_id, owner_mailbox_id, name, size_bytes, storage_key, sha256, version) VALUES (?, ?, ?, 'a.bin', ?, 'k1', 'h1', 1)",
        [file1Id, domainId, mailboxId, size1]
      );
      await conn.query(
        "INSERT INTO workspace_drive_versions (id, file_id, version, storage_key, size_bytes, sha256, uploaded_by) VALUES (?, ?, 1, 'k1', ?, 'h1', ?)",
        [crypto.randomUUID(), file1Id, size1, mailboxId]
      );
      return file1Id;
    });
    assert.equal(up1.ok, true);

    // Upload 1.0 MB exceeding 2 MB quota -> rejected
    const up2 = await runWithDriveQuotaCheck(mailboxId, 1024 * 1024, async () => "should-not-run");
    assert.equal(up2.ok, false);

    // Moving file to trash does NOT free space
    await pool.query("UPDATE workspace_drive_files SET is_trashed = TRUE WHERE id = ?", [file1Id]);
    const afterTrash = await getMailboxDriveQuotaStatus(mailboxId);
    assert.equal(afterTrash.used_bytes, size1);

    // Setting quota below current usage (1 MB < 1.2 MB) is blocked
    const belowRes = await updateMailboxDriveQuota({
      mailboxId,
      newQuotaBytes: 1024 * 1024,
      actorId: "admin-1",
    });
    assert.equal(belowRes.updated, false);
    assert.equal(belowRes.reason, "BELOW_USED_SPACE");

    // Shared file counts against owner, not recipient
    await pool.query("UPDATE workspace_drive_files SET is_shared = TRUE WHERE id = ?", [file1Id]);
    const bobStatus = await getMailboxDriveQuotaStatus(recipientId);
    assert.equal(bobStatus.used_bytes, 0);

    // Permanent delete frees space
    await pool.query("DELETE FROM workspace_drive_versions WHERE file_id = ?", [file1Id]);
    await pool.query("DELETE FROM workspace_drive_files WHERE id = ?", [file1Id]);
    const afterDelete = await getMailboxDriveQuotaStatus(mailboxId);
    assert.equal(afterDelete.used_bytes, 0);

    // Concurrent uploads (two 1.5 MB uploads against 2 MB quota): only ONE may succeed
    const size15 = Math.round(1.5 * 1024 * 1024);
    const [r1, r2] = await Promise.all([
      runWithDriveQuotaCheck(mailboxId, size15, async (conn) => {
        const id = crypto.randomUUID();
        await conn.query(
          "INSERT INTO workspace_drive_files (id, domain_id, owner_mailbox_id, name, size_bytes, storage_key, sha256, version) VALUES (?, ?, ?, 'c1.bin', ?, 'kc1', 'hc1', 1)",
          [id, domainId, mailboxId, size15]
        );
        await conn.query(
          "INSERT INTO workspace_drive_versions (id, file_id, version, storage_key, size_bytes, sha256, uploaded_by) VALUES (?, ?, 1, 'kc1', ?, 'hc1', ?)",
          [crypto.randomUUID(), id, size15, mailboxId]
        );
        return id;
      }),
      runWithDriveQuotaCheck(mailboxId, size15, async (conn) => {
        const id = crypto.randomUUID();
        await conn.query(
          "INSERT INTO workspace_drive_files (id, domain_id, owner_mailbox_id, name, size_bytes, storage_key, sha256, version) VALUES (?, ?, ?, 'c2.bin', ?, 'kc2', 'hc2', 1)",
          [id, domainId, mailboxId, size15]
        );
        await conn.query(
          "INSERT INTO workspace_drive_versions (id, file_id, version, storage_key, size_bytes, sha256, uploaded_by) VALUES (?, ?, 1, 'kc2', ?, 'hc2', ?)",
          [crypto.randomUUID(), id, size15, mailboxId]
        );
        return id;
      }),
    ]);
    assert.equal([r1.ok, r2.ok].filter(Boolean).length, 1);

    // Audit log recorded quota update
    const [auditRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT action FROM audit_logs WHERE action = 'drive.quota.updated' AND target_id = ?",
      [mailboxId]
    );
    assert.equal(auditRows.length, 1);
  } finally {
    await resetDbPools();
    delete process.env.DB_DRIVER;
    delete process.env.SQLITE_PATH;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
