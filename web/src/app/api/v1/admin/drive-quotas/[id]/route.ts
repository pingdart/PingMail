import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import {
  computeDriveQuotaStatus,
  formatDriveBytes,
  parseDriveQuotaToBytes,
  updateMailboxDriveQuota,
} from "@/lib/drive-quota";
import { requireAdmin } from "@/lib/rbac";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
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

  const parsed = parseDriveQuotaToBytes(body.value, body.unit);
  if (!parsed.bytes) {
    return fail("VALIDATION_ERROR", parsed.error ?? "Invalid Drive quota value.", 400);
  }

  const { id } = await context.params;
  const result = await updateMailboxDriveQuota({
    mailboxId: id,
    newQuotaBytes: parsed.bytes,
    actorId: auth.user.id,
  });

  if (!result.updated) {
    if (result.reason === "NOT_FOUND") {
      return fail("NOT_FOUND", "Mailbox not found.", 404);
    }
    if (result.reason === "BELOW_USED_SPACE") {
      return fail(
        "QUOTA_BELOW_USED_SPACE",
        `Cannot set Drive allocation (${formatDriveBytes(parsed.bytes)}) below user's current used space (${formatDriveBytes(result.used_bytes ?? 0)}).`,
        409
      );
    }
    return fail("UPDATE_FAILED", "Failed to update Drive quota.", 500);
  }

  return ok({
    mailbox_id: id,
    previous_bytes: result.previous_bytes,
    allocated_bytes: result.new_bytes,
    used_bytes: result.used_bytes,
    quota: computeDriveQuotaStatus(result.used_bytes ?? 0, result.new_bytes ?? parsed.bytes),
  });
}
