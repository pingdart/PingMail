import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";
import { emitWorkspaceNotification } from "@/lib/workspace-notifications";

function toUtcIso(raw: string): string | null {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function parseIcsDate(raw: string): string | null {
  const clean = raw.trim().replace(/^.*:/, "");
  // Format: 20261230T100000Z or 20261230T100000 or 20261230
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return toUtcIso(clean);
  const [, y, mo, d, hh = "00", mm = "00", ss = "00"] = m;
  return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}Z`).toISOString();
}

export async function GET() {
  const access = await requireWorkspaceAccess("calendar");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  // Ensure default personal calendar exists
  const [existingCals] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM workspace_calendars WHERE owner_mailbox_id = ? LIMIT 1",
    [mailbox.id]
  );
  if (existingCals.length === 0) {
    await getPool().query(
      `INSERT INTO workspace_calendars (id, domain_id, owner_mailbox_id, name, color, timezone, is_default, is_shared)
       VALUES (?, ?, ?, 'My Calendar', '#0891b2', 'UTC', TRUE, FALSE)`,
      [crypto.randomUUID(), mailbox.domain_id, mailbox.id]
    );
  }

  const [calRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, domain_id, owner_mailbox_id, name, color, timezone, is_default, is_shared
     FROM workspace_calendars
     WHERE owner_mailbox_id = ? OR (domain_id = ? AND is_shared = TRUE)
     ORDER BY is_default DESC, name ASC`,
    [mailbox.id, mailbox.domain_id]
  );

  const calendars = calRows.map((c) => ({
    id: String(c.id),
    name: String(c.name),
    color: String(c.color),
    timezone: String(c.timezone),
    is_default: Boolean(c.is_default),
    is_shared: Boolean(c.is_shared),
    is_owner: String(c.owner_mailbox_id) === mailbox.id,
  }));

  const calIds = calendars.map((c) => c.id);
  let eventRows: mysql.RowDataPacket[] = [];
  if (calIds.length > 0) {
    const placeholders = calIds.map(() => "?").join(",");
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT DISTINCT e.id, e.calendar_id, e.organizer_mailbox_id, e.uid_ics, e.title, e.description,
              e.location, e.meeting_url, e.start_utc, e.end_utc, e.original_timezone,
              e.all_day, e.rrule, e.status, e.reminder_minutes, e.version
       FROM workspace_calendar_events e
       LEFT JOIN workspace_calendar_attendees a ON a.event_id = e.id
       WHERE e.domain_id = ? AND (e.calendar_id IN (${placeholders}) OR a.email = ?)
       ORDER BY e.start_utc ASC
       LIMIT 500`,
      [mailbox.domain_id, ...calIds, mailbox.email]
    );
    eventRows = rows;
  }

  const eventIds = eventRows.map((e) => String(e.id));
  const attendeeMap = new Map<string, { email: string; name: string; rsvp_status: string }[]>();
  if (eventIds.length > 0) {
    const placeholders = eventIds.map(() => "?").join(",");
    const [attRows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT event_id, email, name, rsvp_status
       FROM workspace_calendar_attendees
       WHERE event_id IN (${placeholders})`,
      eventIds
    );
    for (const a of attRows) {
      const eid = String(a.event_id);
      const list = attendeeMap.get(eid) ?? [];
      list.push({
        email: String(a.email),
        name: a.name ? String(a.name) : String(a.email),
        rsvp_status: String(a.rsvp_status),
      });
      attendeeMap.set(eid, list);
    }
  }

  const events = eventRows.map((e) => ({
    id: String(e.id),
    calendar_id: String(e.calendar_id),
    organizer_mailbox_id: String(e.organizer_mailbox_id),
    uid_ics: String(e.uid_ics),
    title: String(e.title),
    description: e.description ? String(e.description) : "",
    location: e.location ? String(e.location) : "",
    meeting_url: e.meeting_url ? String(e.meeting_url) : "",
    start_utc: String(e.start_utc),
    end_utc: String(e.end_utc),
    original_timezone: String(e.original_timezone),
    all_day: Boolean(e.all_day),
    rrule: e.rrule ? String(e.rrule) : "",
    status: String(e.status),
    reminder_minutes: Number(e.reminder_minutes ?? 15),
    version: Number(e.version ?? 1),
    attendees: attendeeMap.get(String(e.id)) ?? [],
  }));

  return ok({ calendars, events });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("calendar");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const action = typeof body.action === "string" ? body.action : "create_event";

  if (action === "create_calendar") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return fail("VALIDATION_ERROR", "Calendar name is required.", 400);
    const id = crypto.randomUUID();
    await getPool().query(
      `INSERT INTO workspace_calendars (id, domain_id, owner_mailbox_id, name, color, timezone, is_default, is_shared)
       VALUES (?, ?, ?, ?, ?, ?, FALSE, ?)`,
      [
        id,
        mailbox.domain_id,
        mailbox.id,
        name,
        typeof body.color === "string" && body.color.trim() ? body.color.trim() : "#0891b2",
        typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim() : "UTC",
        body.is_shared === true,
      ]
    );
    return ok({ id, name }, 201);
  }

  if (action === "rsvp") {
    const eventId = typeof body.event_id === "string" ? body.event_id.trim() : "";
    const status =
      body.rsvp_status === "accepted" ||
      body.rsvp_status === "declined" ||
      body.rsvp_status === "tentative"
        ? body.rsvp_status
        : null;
    if (!eventId || !status) {
      return fail("VALIDATION_ERROR", "event_id and valid rsvp_status are required.", 400);
    }

    const [evRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id, title, organizer_mailbox_id, domain_id FROM workspace_calendar_events WHERE id = ? AND domain_id = ? LIMIT 1",
      [eventId, mailbox.domain_id]
    );
    if (evRows.length === 0) return fail("NOT_FOUND", "Event not found.", 404);

    await getPool().query(
      "UPDATE workspace_calendar_attendees SET rsvp_status = ?, responded_at = CURRENT_TIMESTAMP WHERE event_id = ? AND email = ?",
      [status, eventId, mailbox.email]
    );

    const ev = evRows[0];
    if (String(ev.organizer_mailbox_id) !== mailbox.id) {
      await emitWorkspaceNotification({
        mailboxId: String(ev.organizer_mailbox_id),
        domainId: mailbox.domain_id,
        appKey: "calendar",
        eventType: "calendar.rsvp",
        title: `${mailbox.email} ${status} "${String(ev.title)}"`,
        linkUrl: "/workspace/calendar",
      });
    }

    return ok({ event_id: eventId, rsvp_status: status });
  }

  if (action === "import_ics") {
    const calendarId = typeof body.calendar_id === "string" ? body.calendar_id.trim() : "";
    const content = typeof body.content === "string" ? body.content : "";
    if (!calendarId || !content.trim()) {
      return fail("VALIDATION_ERROR", "calendar_id and ICS content are required.", 400);
    }
    const [calRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_calendars WHERE id = ? AND owner_mailbox_id = ? LIMIT 1",
      [calendarId, mailbox.id]
    );
    if (calRows.length === 0) return fail("NOT_FOUND", "Calendar not found.", 404);

    const blocks = content.split(/BEGIN:VEVENT/i).slice(1);
    let imported = 0;
    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      let title = "Imported Event";
      let uid = `${crypto.randomUUID()}@pingmail`;
      let start = "";
      let end = "";
      let location = "";
      let description = "";
      let rrule = "";
      for (const raw of lines) {
        const line = raw.trim();
        if (/^SUMMARY:/i.test(line)) title = line.slice(8).trim();
        else if (/^UID:/i.test(line)) uid = line.slice(4).trim();
        else if (/^DTSTART/i.test(line)) start = parseIcsDate(line) ?? "";
        else if (/^DTEND/i.test(line)) end = parseIcsDate(line) ?? "";
        else if (/^LOCATION:/i.test(line)) location = line.slice(9).trim();
        else if (/^DESCRIPTION:/i.test(line)) description = line.slice(12).trim();
        else if (/^RRULE:/i.test(line)) rrule = line.slice(6).trim();
      }
      if (!start) continue;
      if (!end) {
        end = new Date(new Date(start).getTime() + 3600000).toISOString();
      }
      const evId = crypto.randomUUID();
      await getPool().query(
        `INSERT OR IGNORE INTO workspace_calendar_events
          (id, calendar_id, domain_id, organizer_mailbox_id, uid_ics, title, description, location, start_utc, end_utc, original_timezone, all_day, rrule, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UTC', FALSE, ?, 'confirmed')`,
        [evId, calendarId, mailbox.domain_id, mailbox.id, uid, title, description || null, location || null, start, end, rrule || null]
      );
      imported++;
    }
    return ok({ imported }, 201);
  }

  // Create event
  const calendarId = typeof body.calendar_id === "string" ? body.calendar_id.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const startUtc = typeof body.start_utc === "string" ? toUtcIso(body.start_utc) : null;
  const endUtc = typeof body.end_utc === "string" ? toUtcIso(body.end_utc) : null;

  if (!calendarId || !title || !startUtc || !endUtc) {
    return fail("VALIDATION_ERROR", "calendar_id, title, start_utc, and end_utc are required.", 400);
  }

  const [calRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM workspace_calendars WHERE id = ? AND (owner_mailbox_id = ? OR (domain_id = ? AND is_shared = TRUE)) LIMIT 1",
    [calendarId, mailbox.id, mailbox.domain_id]
  );
  if (calRows.length === 0) return fail("NOT_FOUND", "Calendar not found.", 404);

  const eventId = crypto.randomUUID();
  const uidIcs = `${eventId}@pingmail`;
  await getPool().query(
    `INSERT INTO workspace_calendar_events
      (id, calendar_id, domain_id, organizer_mailbox_id, uid_ics, title, description, location, meeting_url, start_utc, end_utc, original_timezone, all_day, rrule, status, reminder_minutes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)`,
    [
      eventId,
      calendarId,
      mailbox.domain_id,
      mailbox.id,
      uidIcs,
      title,
      typeof body.description === "string" ? body.description.trim() || null : null,
      typeof body.location === "string" ? body.location.trim() || null : null,
      typeof body.meeting_url === "string" ? body.meeting_url.trim() || null : null,
      startUtc,
      endUtc,
      typeof body.original_timezone === "string" && body.original_timezone.trim()
        ? body.original_timezone.trim()
        : "UTC",
      body.all_day === true,
      typeof body.rrule === "string" ? body.rrule.trim() || null : null,
      Number.isFinite(Number(body.reminder_minutes)) ? Number(body.reminder_minutes) : 15,
    ]
  );

  const attendees = Array.isArray(body.attendees)
    ? body.attendees
        .map((a) => (typeof a === "string" ? a.trim().toLowerCase() : ""))
        .filter((e) => e.includes("@"))
    : [];

  for (const attEmail of attendees) {
    const [mbRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id, display_name FROM mailboxes WHERE email = ? AND domain_id = ? LIMIT 1",
      [attEmail, mailbox.domain_id]
    );
    const attMb = mbRows[0];
    await getPool().query(
      `INSERT IGNORE INTO workspace_calendar_attendees (id, event_id, mailbox_id, email, name, rsvp_status)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
      [
        crypto.randomUUID(),
        eventId,
        attMb ? String(attMb.id) : null,
        attEmail,
        attMb ? String(attMb.display_name || attEmail) : attEmail,
      ]
    );
    if (attMb && String(attMb.id) !== mailbox.id) {
      await emitWorkspaceNotification({
        mailboxId: String(attMb.id),
        domainId: mailbox.domain_id,
        appKey: "calendar",
        eventType: "calendar.invitation",
        title: `Meeting invite: ${title}`,
        body: `Invited by ${mailbox.email}`,
        linkUrl: "/workspace/calendar",
      });
    }
  }

  return ok({ id: eventId, uid_ics: uidIcs, title }, 201);
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("calendar");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return fail("VALIDATION_ERROR", "Event id is required.", 400);

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, version FROM workspace_calendar_events WHERE id = ? AND organizer_mailbox_id = ? LIMIT 1",
    [id, mailbox.id]
  );
  if (rows.length === 0) return fail("NOT_FOUND", "Event not found.", 404);

  const expectedVersion = typeof body.version === "number" ? body.version : null;
  if (expectedVersion !== null && Number(rows[0].version) !== expectedVersion) {
    return fail("CONFLICT", "Event was modified by another session.", 409);
  }

  await getPool().query(
    `UPDATE workspace_calendar_events
     SET title = COALESCE(?, title),
         description = ?,
         location = ?,
         start_utc = COALESCE(?, start_utc),
         end_utc = COALESCE(?, end_utc),
         rrule = ?,
         version = version + 1,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND organizer_mailbox_id = ?`,
    [
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : null,
      typeof body.description === "string" ? body.description.trim() || null : null,
      typeof body.location === "string" ? body.location.trim() || null : null,
      typeof body.start_utc === "string" ? toUtcIso(body.start_utc) : null,
      typeof body.end_utc === "string" ? toUtcIso(body.end_utc) : null,
      typeof body.rrule === "string" ? body.rrule.trim() || null : null,
      id,
      mailbox.id,
    ]
  );

  return ok({ id, updated: true });
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("calendar");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const id = url.searchParams.get("id")?.trim() ?? "";
  if (!id) return fail("VALIDATION_ERROR", "Event id is required.", 400);

  await getPool().query("DELETE FROM workspace_calendar_attendees WHERE event_id = ?", [id]);
  await getPool().query(
    "DELETE FROM workspace_calendar_events WHERE id = ? AND organizer_mailbox_id = ?",
    [id, mailbox.id]
  );

  return ok({ deleted: id });
}
