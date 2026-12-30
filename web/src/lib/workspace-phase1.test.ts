import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BASIC_ENTITLEMENTS,
  ENTERPRISE_ENTITLEMENTS,
  FREE_ENTITLEMENTS,
} from "./plans.ts";
import { assertForwardOnly } from "./migrations.ts";

describe("PingMail Workspace Phase 1", () => {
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
});
