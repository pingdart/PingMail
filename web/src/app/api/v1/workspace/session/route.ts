import type mysql from "mysql2/promise";
import { ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";
import { getWorkspaceEntitlementSummary } from "@/lib/workspace-auth";

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const summary = await getWorkspaceEntitlementSummary(auth.mailbox.domain_id);

  let unreadNotifications = 0;
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM workspace_notifications WHERE mailbox_id = ? AND is_read = FALSE",
      [auth.mailbox.id]
    );
    unreadNotifications = Number(rows[0]?.cnt ?? 0);
  } catch {
    unreadNotifications = 0;
  }

  return ok({
    mailbox: auth.mailbox,
    edition: summary.edition,
    entitled_apps: summary.entitledApps,
    enabled_apps: summary.enabledApps,
    disabled_by_policy: summary.disabledByPolicy,
    unread_notifications: unreadNotifications,
  });
}
