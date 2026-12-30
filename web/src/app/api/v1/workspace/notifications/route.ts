import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";
import { emitWorkspaceNotification } from "@/lib/workspace-notifications";

export async function GET() {
  const access = await requireWorkspaceAccess("notifications");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, app_key, event_type, title, body, link_url, is_read, read_at, delivery_status, created_at
     FROM workspace_notifications
     WHERE mailbox_id = ?
     ORDER BY created_at DESC
     LIMIT 100`,
    [mailbox.id]
  );

  const [prefRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT in_app_enabled, email_digest_enabled, calendar_reminders, task_reminders, mail_alerts
     FROM workspace_notification_preferences
     WHERE mailbox_id = ?
     LIMIT 1`,
    [mailbox.id]
  );

  const notifications = rows.map((r) => ({
    id: String(r.id),
    app_key: String(r.app_key),
    event_type: String(r.event_type),
    title: String(r.title),
    body: r.body ? String(r.body) : null,
    link_url: r.link_url ? String(r.link_url) : null,
    is_read: Boolean(r.is_read),
    read_at: r.read_at ? String(r.read_at) : null,
    delivery_status: String(r.delivery_status),
    created_at: String(r.created_at),
  }));

  const unread_count = notifications.filter((n) => !n.is_read).length;

  const pref = prefRows[0];
  const preferences = pref
    ? {
        in_app_enabled: Boolean(pref.in_app_enabled),
        email_digest_enabled: Boolean(pref.email_digest_enabled),
        calendar_reminders: Boolean(pref.calendar_reminders),
        task_reminders: Boolean(pref.task_reminders),
        mail_alerts: Boolean(pref.mail_alerts),
      }
    : {
        in_app_enabled: true,
        email_digest_enabled: false,
        calendar_reminders: true,
        task_reminders: true,
        mail_alerts: true,
      };

  return ok({ notifications, unread_count, preferences });
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("notifications");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  if (body.mark_all === true) {
    await getPool().query(
      "UPDATE workspace_notifications SET is_read = TRUE, read_at = CURRENT_TIMESTAMP WHERE mailbox_id = ? AND is_read = FALSE",
      [mailbox.id]
    );
    return ok({ marked_all: true });
  }

  if (typeof body.id === "string" && body.id.trim()) {
    await getPool().query(
      "UPDATE workspace_notifications SET is_read = TRUE, read_at = CURRENT_TIMESTAMP WHERE id = ? AND mailbox_id = ?",
      [body.id.trim(), mailbox.id]
    );
    return ok({ id: body.id.trim(), is_read: true });
  }

  if (body.preferences && typeof body.preferences === "object") {
    const p = body.preferences as Record<string, unknown>;
    const inApp = p.in_app_enabled !== false;
    const digest = p.email_digest_enabled === true;
    const cal = p.calendar_reminders !== false;
    const task = p.task_reminders !== false;
    const mail = p.mail_alerts !== false;

    const [existing] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT mailbox_id FROM workspace_notification_preferences WHERE mailbox_id = ? LIMIT 1",
      [mailbox.id]
    );
    if (existing.length > 0) {
      await getPool().query(
        `UPDATE workspace_notification_preferences
         SET in_app_enabled = ?, email_digest_enabled = ?, calendar_reminders = ?, task_reminders = ?, mail_alerts = ?, updated_at = CURRENT_TIMESTAMP
         WHERE mailbox_id = ?`,
        [inApp, digest, cal, task, mail, mailbox.id]
      );
    } else {
      await getPool().query(
        `INSERT INTO workspace_notification_preferences
          (mailbox_id, in_app_enabled, email_digest_enabled, calendar_reminders, task_reminders, mail_alerts)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [mailbox.id, inApp, digest, cal, task, mail]
      );
    }
    return ok({ updated_preferences: true });
  }

  return fail("VALIDATION_ERROR", "Provide id, mark_all, or preferences.", 400);
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("notifications");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const id = await emitWorkspaceNotification({
    mailboxId: mailbox.id,
    domainId: mailbox.domain_id,
    appKey: "system",
    eventType: "system.test",
    title: "Test Notification",
    body: `Real-time workspace alerts are active for ${mailbox.email}.`,
    linkUrl: "/webmail",
  });

  return ok({ id, sent: Boolean(id) }, 201);
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("notifications");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const id = url.searchParams.get("id")?.trim();
  if (id) {
    await getPool().query(
      "DELETE FROM workspace_notifications WHERE id = ? AND mailbox_id = ?",
      [id, mailbox.id]
    );
    return ok({ deleted: id });
  }

  await getPool().query(
    "DELETE FROM workspace_notifications WHERE mailbox_id = ? AND is_read = TRUE",
    [mailbox.id]
  );
  return ok({ cleared_read: true });
}
