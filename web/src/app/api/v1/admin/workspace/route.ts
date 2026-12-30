import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { requireAdmin } from "@/lib/rbac";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { getActivePlanState } from "@/lib/license-guard";
import { isAppAvailable } from "@/lib/workspace-registry";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const plan = await getActivePlanState();

  const [domainRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, domain, status, is_default FROM domains ORDER BY is_default DESC, domain ASC"
  );
  const [orgRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, domain_id, name, status, settings_json FROM workspace_organizations"
  );
  const [policyRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, domain_id, app_key, enabled, policy_json, updated_by, updated_at FROM workspace_app_policies"
  );
  const [teamRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT t.id, t.domain_id, t.name, t.description, t.created_at, COUNT(m.id) AS member_count
     FROM workspace_teams t
     LEFT JOIN workspace_team_members m ON m.team_id = t.id
     GROUP BY t.id, t.domain_id, t.name, t.description, t.created_at
     ORDER BY t.name ASC`
  );
  const [mbRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, domain_id, email, display_name, status FROM mailboxes WHERE status = 'active' ORDER BY email ASC"
  );

  return ok({
    edition: plan.edition,
    entitled_apps: plan.entitlements.workspace_apps ?? ["mail", "contacts"],
    domains: domainRows.map((d) => ({
      id: String(d.id),
      domain_name: String(d.domain),
      status: String(d.status),
      is_primary: Boolean(d.is_default),
    })),
    organizations: orgRows.map((o) => ({
      id: String(o.id),
      domain_id: String(o.domain_id),
      name: String(o.name),
      status: String(o.status),
      settings_json: o.settings_json ? String(o.settings_json) : "{}",
    })),
    policies: policyRows.map((p) => ({
      id: String(p.id),
      domain_id: String(p.domain_id),
      app_key: String(p.app_key),
      enabled: Boolean(p.enabled),
      policy_json: p.policy_json ? String(p.policy_json) : "{}",
      updated_by: String(p.updated_by),
      updated_at: String(p.updated_at),
    })),
    teams: teamRows.map((t) => ({
      id: String(t.id),
      domain_id: String(t.domain_id),
      name: String(t.name),
      description: t.description ? String(t.description) : "",
      member_count: Number(t.member_count ?? 0),
    })),
    mailboxes: mbRows.map((m) => ({
      id: String(m.id),
      domain_id: String(m.domain_id),
      email: String(m.email),
      display_name: String(m.display_name || m.email),
    })),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const action = typeof body.action === "string" ? body.action : "";

  if (action === "set_app_policy") {
    const domainId = typeof body.domain_id === "string" ? body.domain_id.trim() : "";
    const appKey = typeof body.app_key === "string" ? body.app_key.trim() : "";
    const enabled = body.enabled === true;
    if (!domainId || !appKey) {
      return fail("VALIDATION_ERROR", "domain_id and app_key are required.", 400);
    }

    const plan = await getActivePlanState();
    const entitled = plan.entitlements.workspace_apps ?? ["mail", "contacts"];
    if (enabled && !isAppAvailable(appKey)) {
      return fail(
        "APP_IN_DEVELOPMENT",
        `Cannot enable ${appKey}: application is still in development.`,
        400
      );
    }
    if (
      enabled &&
      appKey !== "notifications" &&
      !entitled.includes(appKey as never)
    ) {
      return fail(
        "PLAN_ENTITLEMENT_REQUIRED",
        `Cannot enable ${appKey} on ${plan.edition} plan.`,
        403
      );
    }

    const [existing] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_app_policies WHERE domain_id = ? AND app_key = ? LIMIT 1",
      [domainId, appKey]
    );
    if (existing.length > 0) {
      await getPool().query(
        "UPDATE workspace_app_policies SET enabled = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [enabled, auth.user.email, existing[0].id]
      );
    } else {
      await getPool().query(
        "INSERT INTO workspace_app_policies (id, domain_id, app_key, enabled, updated_by) VALUES (?, ?, ?, ?, ?)",
        [crypto.randomUUID(), domainId, appKey, enabled, auth.user.email]
      );
    }
    return ok({ domain_id: domainId, app_key: appKey, enabled });
  }

  if (action === "upsert_organization") {
    const domainId = typeof body.domain_id === "string" ? body.domain_id.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const status = body.status === "suspended" ? "suspended" : "active";
    if (!domainId || !name) {
      return fail("VALIDATION_ERROR", "domain_id and name are required.", 400);
    }
    const [existing] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_organizations WHERE domain_id = ? LIMIT 1",
      [domainId]
    );
    if (existing.length > 0) {
      await getPool().query(
        "UPDATE workspace_organizations SET name = ?, status = ?, settings_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [
          name,
          status,
          JSON.stringify(body.settings ?? {}),
          existing[0].id,
        ]
      );
    } else {
      await getPool().query(
        "INSERT INTO workspace_organizations (id, domain_id, name, status, settings_json) VALUES (?, ?, ?, ?, ?)",
        [crypto.randomUUID(), domainId, name, status, JSON.stringify(body.settings ?? {})]
      );
    }
    return ok({ domain_id: domainId, name, status });
  }

  if (action === "create_team") {
    const domainId = typeof body.domain_id === "string" ? body.domain_id.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!domainId || !name) {
      return fail("VALIDATION_ERROR", "domain_id and name are required.", 400);
    }
    const teamId = crypto.randomUUID();
    await getPool().query(
      "INSERT INTO workspace_teams (id, domain_id, name, description, created_by) VALUES (?, ?, ?, ?, ?)",
      [
        teamId,
        domainId,
        name,
        typeof body.description === "string" ? body.description.trim() || null : null,
        auth.user.email,
      ]
    );
    return ok({ id: teamId, name }, 201);
  }

  if (action === "add_team_member") {
    const teamId = typeof body.team_id === "string" ? body.team_id.trim() : "";
    const mailboxId = typeof body.mailbox_id === "string" ? body.mailbox_id.trim() : "";
    if (!teamId || !mailboxId) {
      return fail("VALIDATION_ERROR", "team_id and mailbox_id are required.", 400);
    }
    await getPool().query(
      "INSERT IGNORE INTO workspace_team_members (id, team_id, mailbox_id, role) VALUES (?, ?, ?, ?)",
      [crypto.randomUUID(), teamId, mailboxId, body.role === "lead" ? "lead" : "member"]
    );
    return ok({ team_id: teamId, mailbox_id: mailboxId });
  }

  if (action === "delete_team") {
    const teamId = typeof body.team_id === "string" ? body.team_id.trim() : "";
    if (!teamId) return fail("VALIDATION_ERROR", "team_id is required.", 400);
    await getPool().query("DELETE FROM workspace_team_members WHERE team_id = ?", [teamId]);
    await getPool().query("DELETE FROM workspace_teams WHERE id = ?", [teamId]);
    return ok({ deleted_team: teamId });
  }

  return fail("VALIDATION_ERROR", "Unknown workspace admin action.", 400);
}
