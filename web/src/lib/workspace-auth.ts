import { fail } from "./api-response.ts";
import { requireMailbox, type AuthenticatedMailbox } from "./mailbox-auth.ts";
import type { ProductEdition, WorkspaceAppKey } from "./plans.ts";
import {
  getWorkspaceEntitlementSummary,
  type Phase1AppKey,
} from "./workspace-entitlements.ts";
import { isAppAvailable } from "./workspace-registry.ts";

export { getWorkspaceEntitlementSummary, type Phase1AppKey };

export interface WorkspaceContext {
  mailbox: AuthenticatedMailbox;
  edition: ProductEdition;
  entitledApps: WorkspaceAppKey[];
  enabledApps: Phase1AppKey[];
}

/**
 * Validates mailbox session, app availability, plan entitlements, and domain app policy.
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

  if (!isAppAvailable(appKey)) {
    return {
      response: fail(
        "APP_IN_DEVELOPMENT",
        `The ${appKey} app is currently in development and not yet available.`,
        501
      ),
    };
  }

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
