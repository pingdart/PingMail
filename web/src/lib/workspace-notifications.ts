import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import { publishMailboxEvent } from "./realtime-bus.ts";

export interface EmitNotificationInput {
  mailboxId: string;
  domainId: string;
  appKey: string;
  eventType: string;
  title: string;
  body?: string;
  linkUrl?: string;
}

/**
 * Persists a workspace notification in the database if the user's preferences allow it.
 */
export async function emitWorkspaceNotification(
  input: EmitNotificationInput
): Promise<string | null> {
  try {
    const [prefRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT in_app_enabled, calendar_reminders, task_reminders, mail_alerts FROM workspace_notification_preferences WHERE mailbox_id = ? LIMIT 1",
      [input.mailboxId]
    );
    const pref = prefRows[0];
    if (pref) {
      if (!Boolean(pref.in_app_enabled)) return null;
      if (input.appKey === "calendar" && !Boolean(pref.calendar_reminders)) return null;
      if (input.appKey === "tasks" && !Boolean(pref.task_reminders)) return null;
      if (input.appKey === "mail" && !Boolean(pref.mail_alerts)) return null;
    }

    const id = crypto.randomUUID();
    await getPool().query(
      `INSERT INTO workspace_notifications
        (id, mailbox_id, domain_id, app_key, event_type, title, body, link_url, is_read, delivery_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE, 'delivered')`,
      [
        id,
        input.mailboxId,
        input.domainId,
        input.appKey,
        input.eventType,
        input.title.slice(0, 255),
        input.body ?? null,
        input.linkUrl ?? null,
      ]
    );
    publishMailboxEvent(input.mailboxId, {
      type: input.appKey === "mail" ? "new_mail" : "notification",
      app_key: input.appKey,
      data: {
        id,
        event_type: input.eventType,
        title: input.title,
        body: input.body,
      },
    });
    return id;
  } catch {
    return null;
  }
}
