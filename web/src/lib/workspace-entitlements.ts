import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import { getActivePlanState } from "./license-guard.ts";
import type { ProductEdition, WorkspaceAppKey } from "./plans.ts";
import { isAppAvailable } from "./workspace-registry.ts";

export type Phase1AppKey =
  | "mail"
  | "contacts"
  | "calendar"
  | "tasks"
  | "drive"
  | "notifications";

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
    "drive",
    "notifications",
  ];
  const enabledApps = candidatePhase1.filter((app) => {
    if (!isAppAvailable(app)) return false;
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
