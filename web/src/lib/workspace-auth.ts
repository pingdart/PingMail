import type mysql from "mysql2/promise";
import { fail } from "./api-response.ts";
import { getPool } from "./db.ts";
import { getActivePlanState } from "./license-guard.ts";
import { requireMailbox, type AuthenticatedMailbox } from "./mailbox-auth.ts";
import type { ProductEdition, WorkspaceAppKey } from "./plans.ts";

export type Phase1AppKey = "mail" | "contacts" | "calendar" | "tasks" | "notifications";

export interface WorkspaceContext {
  mailbox: AuthenticatedMailbox;
  edition: ProductEdition;
  entitledApps: WorkspaceAppKey[];
  enabledApps: Phase1AppKey[];
}

export async function getWorkspaceEntitlementSummary(domainId: string): Promise<{
  edition: ProductEdition;
  entitledApps: WorkspaceAppKey[];
  enabledApps: Phase1AppKey[];
  disabledByPolicy: string[];
}> {
  const plan = await getActivePlanState();
  const entitledApps: WorkspaceAppKey[] =
    plan.entitlements.workspace_apps ?? ["mail", "contacts"];

  const disabledByPolicy: string[] = [];
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT app_key, enabled FROM workspace_app_policies WHERE domain_id = ?",
      [domainId]
    );
    for (const row of rows) {
      if (!Boolean(row.enabled)) {
        disabledByPolicy.push(String(row.app_key));
      }
    }
  } catch {
    // Table may not exist before migration 0009 runs
  }

  const candidatePhase1: Phase1AppKey[] = [
    "mail",
    "contacts",
    "calendar",
    "tasks",
    "notifications",
  ];
  const enabledApps = candidatePhase1.filter((app) => {
    if (app === "notifications") return !disabledByPolicy.includes("notifications");
    const planAllowed = entitledApps.includes(app);
    return planAllowed && !disabledByPolicy.includes(app);
  });

  return {
    edition: plan.edition,
    entitledApps,
    enabledApps,
    disabledByPolicy,
  };
}

/**
 * Validates mailbox session, plan entitlements, and domain app policy.
 * Enforces cross-organization isolation via `mailbox.domain_id`.
 */
export async function requireWorkspaceAccess(
  appKey: Phase1AppKey
): Promise<
  | { ctx: WorkspaceContext; response?: never }
  | { ctx?: never; response: Response }
> {
  const auth = await requireMailbox();
  if (auth.response) return { response: auth.response };

  const summary = await getWorkspaceEntitlementSummary(auth.mailbox.domain_id);

  if (appKey !== "notifications" && !summary.entitledApps.includes(appKey)) {
    return {
      response: fail(
        "PLAN_ENTITLEMENT_REQUIRED",
        `The ${appKey} app requires a Basic or Enterprise plan (current: ${summary.edition}).`,
        403
      ),
    };
  }

  if (summary.disabledByPolicy.includes(appKey)) {
    return {
      response: fail(
        "APP_DISABLED_BY_ADMIN",
        `The ${appKey} app is disabled for your organization by an administrator.`,
        403
      ),
    };
  }

  return {
    ctx: {
      mailbox: auth.mailbox,
      edition: summary.edition,
      entitledApps: summary.entitledApps,
      enabledApps: summary.enabledApps,
    },
  };
}
