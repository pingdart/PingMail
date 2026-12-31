import { ok } from "@/lib/api-response";
import { getMailboxDriveQuotaStatus } from "@/lib/drive-quota";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

export async function GET() {
  const access = await requireWorkspaceAccess("drive");
  if (access.response) return access.response;

  const quota = await getMailboxDriveQuotaStatus(access.ctx.mailbox.id);
  return ok({ quota });
}
