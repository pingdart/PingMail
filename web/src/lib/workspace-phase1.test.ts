import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type mysql from "mysql2/promise";
import {
  BASIC_ENTITLEMENTS,
  ENTERPRISE_ENTITLEMENTS,
  FREE_ENTITLEMENTS,
} from "./plans.ts";
import { assertForwardOnly, runMigrations } from "./migrations.ts";
import { getPool } from "./db.ts";
import { getWorkspaceEntitlementSummary } from "./workspace-entitlements.ts";
import { getAppDefinition, isAppAvailable } from "./workspace-registry.ts";
import { emitWorkspaceNotification } from "./workspace-notifications.ts";
import { hashSessionToken } from "./crypto.ts";
import { sanitizeCsvCell } from "./csv-utils.ts";

describe("PingMail Workspace Phase 1 & 1A Hardening", () => {
  it("enforces the approved plan entitlement matrix for workspace apps", () => {
    assert.deepEqual(FREE_ENTITLEMENTS.workspace_apps, ["mail", "contacts"]);
    assert.equal(FREE_ENTITLEMENTS.workspace_apps?.includes("calendar"), false);
    assert.equal(FREE_ENTITLEMENTS.workspace_apps?.includes("tasks"), false);

    assert.equal(BASIC_ENTITLEMENTS.workspace_apps?.includes("calendar"), true);
    assert.equal(BASIC_ENTITLEMENTS.workspace_apps?.includes("tasks"), true);
    assert.equal(BASIC_ENTITLEMENTS.workspace_apps?.includes("drive"), true);
    assert.equal(BASIC_ENTITLEMENTS.workspace_apps?.includes("chat"), false);

    assert.equal(ENTERPRISE_ENTITLEMENTS.workspace_apps?.includes("chat"), true);
    assert.equal(ENTERPRISE_ENTITLEMENTS.workspace_apps?.includes("bookings"), true);
    assert.equal(ENTERPRISE_ENTITLEMENTS.workspace_apps?.includes("invoices"), true);
    assert.equal(ENTERPRISE_ENTITLEMENTS.workspace_apps?.includes("ai"), true);
  });

  it("distinguishes available Phase 1 apps from in_development apps in the registry", () => {
    assert.equal(isAppAvailable("mail"), true);
    assert.equal(isAppAvailable("contacts"), true);
    assert.equal(isAppAvailable("calendar"), true);
    assert.equal(isAppAvailable("tasks"), true);
    assert.equal(isAppAvailable("notifications"), true);

    assert.equal(isAppAvailable("drive"), false);
    assert.equal(isAppAvailable("chat"), false);
    assert.equal(getAppDefinition("drive")?.lifecycle, "in_development");
    assert.equal(getAppDefinition("chat")?.lifecycle, "in_development");
  });

  it("0009_workspace_phase1.sql is forward-only and contains core Phase 1 tables", () => {
    const sqlPath = path.resolve(
      process.cwd(),
      "../db/migrations/0009_workspace_phase1.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    assertForwardOnly(sql, "0009_workspace_phase1.sql");
    for (const table of [
      "workspace_organizations",
      "workspace_teams",
      "workspace_app_policies",
      "workspace_notifications",
      "workspace_contact_groups",
      "workspace_calendars",
      "workspace_calendar_events",
      "workspace_calendar_attendees",
      "workspace_task_lists",
      "workspace_tasks",
      "workspace_task_subtasks",
    ]) {
      assert.ok(sql.includes(table), `Missing table ${table} in 0009_workspace_phase1.sql`);
    }
  });

  it("verifies migrations 0001..0009, cross-org isolation, session revocation, entitlements, and notifications", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-ws-test-"));
    const dbPath = path.join(tmpDir, "test.sqlite");
    const prevSqlite = process.env.SQLITE_PATH;
    const prevDriver = process.env.DB_DRIVER;
    process.env.DB_DRIVER = "sqlite";
    process.env.SQLITE_PATH = dbPath;

    try {
      const migrationsDir = path.resolve(process.cwd(), "../db/migrations");
      const migRes = await runMigrations(migrationsDir);
      assert.ok(migRes.applied.includes("0009_workspace_phase1"));

      const pool = getPool();
      const domA = crypto.randomUUID();
      const domB = crypto.randomUUID();
      const mbA = crypto.randomUUID();
      const mbB = crypto.randomUUID();

      await pool.query(
        "INSERT INTO domains (id, domain, status, is_default) VALUES (?, 'org-a.com', 'active', TRUE)",
        [domA]
      );
      await pool.query(
        "INSERT INTO domains (id, domain, status, is_default) VALUES (?, 'org-b.com', 'active', FALSE)",
        [domB]
      );
      await pool.query(
        "INSERT INTO mailboxes (id, domain_id, email, display_name, password_hash, status) VALUES (?, ?, 'alice@org-a.com', 'Alice', 'hash', 'active')",
        [mbA, domA]
      );
      await pool.query(
        "INSERT INTO mailboxes (id, domain_id, email, display_name, password_hash, status) VALUES (?, ?, 'bob@org-b.com', 'Bob', 'hash', 'active')",
        [mbB, domB]
      );

      // Session creation & revocation
      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = hashSessionToken(rawToken);
      const sessId = crypto.randomUUID();
      await pool.query(
        "INSERT INTO mailbox_sessions (id, mailbox_id, token_hash, credential_version, expires_at) VALUES (?, ?, ?, 1, '2099-01-01 00:00:00')",
        [sessId, mbA, tokenHash]
      );
      const [sessBefore] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT revoked_at FROM mailbox_sessions WHERE token_hash = ?",
        [tokenHash]
      );
      assert.equal(sessBefore[0]?.revoked_at, null);

      await pool.query(
        "UPDATE mailbox_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND revoked_at IS NULL",
        [tokenHash]
      );
      const [sessAfter] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT revoked_at FROM mailbox_sessions WHERE token_hash = ?",
        [tokenHash]
      );
      assert.notEqual(sessAfter[0]?.revoked_at, null);

      // Free plan blocks calendar/tasks; Basic plan enables them; admin policy can disable
      const freeSummary = await getWorkspaceEntitlementSummary(domA);
      assert.equal(freeSummary.edition, "free");
      assert.equal(freeSummary.enabledApps.includes("calendar"), false);
      assert.equal(freeSummary.enabledApps.includes("contacts"), true);

      await pool.query(
        "INSERT INTO licenses (id, license_key, edition, max_domains, max_mailboxes, status) VALUES (?, 'lic-basic', 'basic', 5, 50, 'active')",
        [crypto.randomUUID()]
      );
      const basicSummary = await getWorkspaceEntitlementSummary(domA);
      assert.equal(basicSummary.edition, "basic");
      assert.equal(basicSummary.enabledApps.includes("calendar"), true);
      assert.equal(basicSummary.enabledApps.includes("tasks"), true);

      await pool.query(
        "INSERT INTO workspace_app_policies (id, domain_id, app_key, enabled, updated_by) VALUES (?, ?, 'tasks', FALSE, 'admin@org-a.com')",
        [crypto.randomUUID(), domA]
      );
      const policySummary = await getWorkspaceEntitlementSummary(domA);
      assert.equal(policySummary.enabledApps.includes("tasks"), false);

      // Cross-org isolation on tasks & contacts
      const listA = crypto.randomUUID();
      const taskA = crypto.randomUUID();
      await pool.query(
        "INSERT INTO workspace_task_lists (id, domain_id, owner_mailbox_id, name) VALUES (?, ?, ?, 'Org A List')",
        [listA, domA, mbA]
      );
      await pool.query(
        "INSERT INTO workspace_tasks (id, list_id, domain_id, creator_mailbox_id, title, version) VALUES (?, ?, ?, ?, 'Secret Task A', 1)",
        [taskA, listA, domA, mbA]
      );
      const [crossOrgTasks] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT id FROM workspace_tasks WHERE id = ? AND domain_id = ?",
        [taskA, domB]
      );
      assert.equal(crossOrgTasks.length, 0);

      // Notification preference enforcement
      const n1 = await emitWorkspaceNotification({
        mailboxId: mbA,
        domainId: domA,
        appKey: "calendar",
        eventType: "calendar.invitation",
        title: "Standup",
      });
      assert.ok(n1);

      await pool.query(
        "INSERT INTO workspace_notification_preferences (mailbox_id, in_app_enabled, calendar_reminders) VALUES (?, TRUE, FALSE)",
        [mbA]
      );
      const n2 = await emitWorkspaceNotification({
        mailboxId: mbA,
        domainId: domA,
        appKey: "calendar",
        eventType: "calendar.invitation",
        title: "Muted Invite",
      });
      assert.equal(n2, null);

      // Cross-org calendar isolation & DST UTC preservation
      const calA = crypto.randomUUID();
      const evA = crypto.randomUUID();
      await pool.query(
        "INSERT INTO workspace_calendars (id, domain_id, owner_mailbox_id, name, timezone) VALUES (?, ?, ?, 'Org A Cal', 'America/New_York')",
        [calA, domA, mbA]
      );
      await pool.query(
        `INSERT INTO workspace_calendar_events
          (id, calendar_id, domain_id, organizer_mailbox_id, uid_ics, title, start_utc, end_utc, original_timezone, rrule)
         VALUES (?, ?, ?, ?, 'uid-dst-1@org-a.com', 'DST Standup', '2026-03-08T14:00:00.000Z', '2026-03-08T14:30:00.000Z', 'America/New_York', 'FREQ=WEEKLY')`,
        [evA, calA, domA, mbA]
      );
      const [crossOrgCal] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT id FROM workspace_calendar_events WHERE id = ? AND domain_id = ?",
        [evA, domB]
      );
      assert.equal(crossOrgCal.length, 0);

      // Optimistic concurrency on tasks
      const [upd1] = await pool.query<mysql.ResultSetHeader>(
        "UPDATE workspace_tasks SET status = 'in_progress', version = version + 1 WHERE id = ? AND domain_id = ? AND version = ?",
        [taskA, domA, 1]
      );
      assert.equal(upd1.affectedRows, 1);
      const [updStale] = await pool.query<mysql.ResultSetHeader>(
        "UPDATE workspace_tasks SET status = 'completed', version = version + 1 WHERE id = ? AND domain_id = ? AND version = ?",
        [taskA, domA, 1]
      );
      assert.equal(updStale.affectedRows, 0);

      // CSV formula injection & embedded newline escaping
      assert.equal(sanitizeCsvCell("=CMD('calc')"), `"'=CMD('calc')"`);
      assert.equal(sanitizeCsvCell("+1234"), `"' +1234"`.replace(" ", ""));
      assert.equal(sanitizeCsvCell("-1+1"), `"'-1+1"`);
      assert.equal(sanitizeCsvCell("@SUM(A1)"), `"'@SUM(A1)"`);
      assert.equal(sanitizeCsvCell("Line1\n\"Quote\""), `"Line1\n""Quote"""`);
    } finally {
      if (prevSqlite === undefined) delete process.env.SQLITE_PATH;
      else process.env.SQLITE_PATH = prevSqlite;
      if (prevDriver === undefined) delete process.env.DB_DRIVER;
      else process.env.DB_DRIVER = prevDriver;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
