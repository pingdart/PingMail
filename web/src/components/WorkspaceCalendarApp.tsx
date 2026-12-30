"use client";

import { useCallback, useEffect, useState } from "react";
import { Calendar as CalIcon, Check, Clock, Download, Plus, Trash2, Upload, X } from "lucide-react";

interface CalendarItem {
  id: string;
  name: string;
  color: string;
  timezone: string;
  is_default: boolean;
  is_shared: boolean;
}

interface CalendarEvent {
  id: string;
  calendar_id: string;
  title: string;
  description: string;
  location: string;
  meeting_url: string;
  start_utc: string;
  end_utc: string;
  original_timezone: string;
  all_day: boolean;
  rrule: string;
  status: string;
  attendees: { email: string; name: string; rsvp_status: string }[];
}

export function WorkspaceCalendarApp({
  mailboxEmail,
}: {
  mailboxEmail: string;
}) {
  const [calendars, setCalendars] = useState<CalendarItem[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [blockedMsg, setBlockedMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [view, setView] = useState<"agenda" | "week" | "ics">("agenda");

  const [newCalName, setNewCalName] = useState("");
  const [icsText, setIcsText] = useState("");
  const [eventForm, setEventForm] = useState({
    calendar_id: "",
    title: "",
    start_utc: "",
    end_utc: "",
    original_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    location: "",
    meeting_url: "",
    rrule: "",
    attendees: "",
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/workspace/calendar").then((r) => r.json());
      if (res?.success) {
        setBlockedMsg(null);
        setCalendars(res.data.calendars);
        setEvents(res.data.events);
        setEventForm((prev) => ({
          ...prev,
          calendar_id: prev.calendar_id || res.data.calendars[0]?.id || "",
        }));
      } else if (res?.error?.code === "PLAN_ENTITLEMENT_REQUIRED" || res?.error?.code === "APP_DISABLED_BY_ADMIN") {
        setBlockedMsg(res.error.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-xs font-semibold text-slate-500 dark:text-slate-400">
        <span className="mr-2.5 h-4 w-4 animate-spin rounded-full border-2 border-[#0891b2] border-t-transparent" />
        Loading Calendar...
      </div>
    );
  }

  if (blockedMsg) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="rounded-[12px] border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[12px] bg-[#06122E] text-[#67F5FF]">
            <CalIcon className="h-7 w-7" />
          </div>
          <span className="mt-4 inline-block rounded-full bg-cyan-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
            Basic &amp; Enterprise Feature
          </span>
          <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            Unlock PingMail Calendar
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {blockedMsg}
          </p>
          <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            Administrators can activate a <strong>7-Day Free Trial</strong> or upgrade in{" "}
            <span className="font-semibold text-[#0891b2] dark:text-[#67F5FF]">
              Admin → Licensing &amp; Plans
            </span>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Calendar & Scheduling
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            UTC-normalized events, recurring schedules (RRULE), team invitations, and ICS import/export.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
            {(
              [
                ["agenda", "Agenda"],
                ["week", "Upcoming"],
                ["ics", "Import ICS"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setView(k)}
                className={`px-3.5 py-1 text-xs font-semibold ${
                  view === k
                    ? "bg-[#06122E] text-[#67F5FF]"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <a
            href="/api/v1/workspace/calendar/ics"
            className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" /> Export .ics
          </a>
        </div>
      </div>

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
        </div>
      )}

      {view === "ics" ? (
        <div className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Upload className="h-4 w-4 text-[#0891b2]" /> Import iCalendar (.ics)
          </h2>
          <textarea
            rows={8}
            value={icsText}
            onChange={(e) => setIcsText(e.target.value)}
            placeholder="Paste BEGIN:VCALENDAR ... END:VCALENDAR content"
            className="w-full rounded-[8px] border border-slate-200 bg-slate-50 p-3 font-mono text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
          <button
            type="button"
            onClick={async () => {
              const res = await fetch("/api/v1/workspace/calendar", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "import_ics",
                  calendar_id: eventForm.calendar_id,
                  content: icsText,
                }),
              }).then((r) => r.json());
              if (res?.success) {
                setStatus(`Imported ${res.data.imported} events.`);
                setIcsText("");
                setView("agenda");
                await load();
              } else {
                setStatus(res?.error?.message ?? "ICS import failed.");
              }
            }}
            className="bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF]"
          >
            Import Events
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setStatus(null);
                const attendees = eventForm.attendees
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                const res = await fetch("/api/v1/workspace/calendar", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ ...eventForm, attendees }),
                }).then((r) => r.json());
                if (res?.success) {
                  setEventForm((prev) => ({
                    ...prev,
                    title: "",
                    location: "",
                    meeting_url: "",
                    rrule: "",
                    attendees: "",
                  }));
                  setStatus("Event scheduled.");
                  await load();
                } else {
                  setStatus(res?.error?.message ?? "Failed to create event.");
                }
              }}
              className="space-y-3 rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
            >
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Plus className="h-4 w-4 text-[#0891b2]" /> Schedule Event
              </h2>
              <select
                value={eventForm.calendar_id}
                onChange={(e) => setEventForm({ ...eventForm, calendar_id: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.timezone})
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Event Title"
                value={eventForm.title}
                onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500">Start</label>
                <input
                  type="datetime-local"
                  required
                  value={eventForm.start_utc}
                  onChange={(e) => setEventForm({ ...eventForm, start_utc: e.target.value })}
                  className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500">End</label>
                <input
                  type="datetime-local"
                  required
                  value={eventForm.end_utc}
                  onChange={(e) => setEventForm({ ...eventForm, end_utc: e.target.value })}
                  className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <input
                placeholder="Location or Meeting Link"
                value={eventForm.location}
                onChange={(e) => setEventForm({ ...eventForm, location: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <select
                value={eventForm.rrule}
                onChange={(e) => setEventForm({ ...eventForm, rrule: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              >
                <option value="">Does not repeat</option>
                <option value="FREQ=DAILY">Daily (FREQ=DAILY)</option>
                <option value="FREQ=WEEKLY">Weekly (FREQ=WEEKLY)</option>
                <option value="FREQ=MONTHLY">Monthly (FREQ=MONTHLY)</option>
                <option value="FREQ=YEARLY">Yearly (FREQ=YEARLY)</option>
              </select>
              <input
                placeholder="Invite attendees (comma-separated emails)"
                value={eventForm.attendees}
                onChange={(e) => setEventForm({ ...eventForm, attendees: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <button
                type="submit"
                className="w-full bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
              >
                Create Event
              </button>
            </form>

            <div className="space-y-2 rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Calendars ({calendars.length})
              </h3>
              <div className="flex gap-2">
                <input
                  placeholder="New calendar"
                  value={newCalName}
                  onChange={(e) => setNewCalName(e.target.value)}
                  className="flex-1 border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newCalName.trim()) return;
                    await fetch("/api/v1/workspace/calendar", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "create_calendar", name: newCalName }),
                    });
                    setNewCalName("");
                    await load();
                  }}
                  className="bg-[#0891b2] px-3 text-xs font-semibold text-white"
                >
                  Add
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-8 dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">
              {view === "agenda" ? "Agenda" : "Upcoming Events"} ({events.length})
            </h2>
            {events.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                No events scheduled yet.
              </p>
            ) : (
              <div className="space-y-3">
                {events.map((ev) => {
                  const myInvite = ev.attendees.find((a) => a.email === mailboxEmail);
                  return (
                    <div
                      key={ev.id}
                      className="rounded-[8px] border border-slate-200 p-4 dark:border-white/10"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {ev.title}
                            </span>
                            {ev.rrule && (
                              <span className="rounded-full bg-cyan-50 px-2 py-0.5 text-[10px] font-semibold text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                                {ev.rrule}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                            <Clock className="h-3.5 w-3.5" />
                            {new Date(ev.start_utc).toLocaleString()} — {new Date(ev.end_utc).toLocaleTimeString()} ({ev.original_timezone})
                          </p>
                          {ev.location && (
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Location: {ev.location}
                            </p>
                          )}
                          {ev.attendees.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {ev.attendees.map((a) => (
                                <span
                                  key={a.email}
                                  className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-white/10 dark:text-slate-200"
                                >
                                  {a.email} · {a.rsvp_status}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {myInvite && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await fetch("/api/v1/workspace/calendar", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      action: "rsvp",
                                      event_id: ev.id,
                                      rsvp_status: "accepted",
                                    }),
                                  });
                                  await load();
                                }}
                                className="flex items-center gap-1 bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                <Check className="h-3 w-3" /> Accept
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await fetch("/api/v1/workspace/calendar", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      action: "rsvp",
                                      event_id: ev.id,
                                      rsvp_status: "declined",
                                    }),
                                  });
                                  await load();
                                }}
                                className="flex items-center gap-1 bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                <X className="h-3 w-3" /> Decline
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch(
                                `/api/v1/workspace/calendar?id=${encodeURIComponent(ev.id)}`,
                                { method: "DELETE" }
                              );
                              await load();
                            }}
                            className="flex h-8 w-8 items-center justify-center border border-slate-200 text-rose-600 hover:bg-rose-50 dark:border-white/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
