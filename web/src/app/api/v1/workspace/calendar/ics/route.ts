import type mysql from "mysql2/promise";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

function toIcsUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export async function GET(req: Request) {
  const access = await requireWorkspaceAccess("calendar");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const calendarId = url.searchParams.get("calendar_id")?.trim() ?? "";

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    calendarId
      ? `SELECT e.uid_ics, e.title, e.description, e.location, e.start_utc, e.end_utc, e.rrule, e.status
         FROM workspace_calendar_events e
         JOIN workspace_calendars c ON c.id = e.calendar_id
         WHERE e.calendar_id = ? AND e.domain_id = ? AND (c.owner_mailbox_id = ? OR c.is_shared = TRUE)`
      : `SELECT e.uid_ics, e.title, e.description, e.location, e.start_utc, e.end_utc, e.rrule, e.status
         FROM workspace_calendar_events e
         JOIN workspace_calendars c ON c.id = e.calendar_id
         WHERE e.domain_id = ? AND c.owner_mailbox_id = ?`,
    calendarId ? [calendarId, mailbox.domain_id, mailbox.id] : [mailbox.domain_id, mailbox.id]
  );

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PingMail Workspace//Calendar//EN",
    "CALSCALE:GREGORIAN",
  ];

  for (const r of rows) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${String(r.uid_ics)}`);
    lines.push(`DTSTART:${toIcsUtc(String(r.start_utc))}`);
    lines.push(`DTEND:${toIcsUtc(String(r.end_utc))}`);
    lines.push(`SUMMARY:${String(r.title ?? "")}`);
    if (r.description) lines.push(`DESCRIPTION:${String(r.description).replace(/\r?\n/g, "\\n")}`);
    if (r.location) lines.push(`LOCATION:${String(r.location)}`);
    if (r.rrule) lines.push(`RRULE:${String(r.rrule)}`);
    lines.push(`STATUS:${String(r.status ?? "confirmed").toUpperCase()}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  return new Response(lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="pingmail-calendar.ics"',
    },
  });
}
