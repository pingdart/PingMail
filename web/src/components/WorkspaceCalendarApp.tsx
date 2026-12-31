"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Calendar as CalIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  MapPin,
  Plus,
  Repeat,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatLocalDateTime, formatLocalTime, parseUtcTimestamp } from "@/lib/date-utils";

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
  const [view, setView] = useState<"agenda" | "month" | "ics">("agenda");
  const [monthCursor, setMonthCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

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
                ["month", "Month Grid"],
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
                  body: JSON.stringify({
                    ...eventForm,
                    start_utc: eventForm.start_utc
                      ? new Date(eventForm.start_utc).toISOString()
                      : "",
                    end_utc: eventForm.end_utc
                      ? new Date(eventForm.end_utc).toISOString()
                      : "",
                    attendees,
                  }),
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
                {calendars.map((c) => {
                  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || c.timezone;
                  const tzLabel = c.timezone === "UTC" ? localTz : c.timezone;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} ({tzLabel})
                    </option>
                  );
                })}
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
            {view === "month" ? (
              (() => {
                const year = monthCursor.getFullYear();
                const month = monthCursor.getMonth();
                const firstDay = new Date(year, month, 1).getDay();
                const daysInMonth = new Date(year, month + 1, 0).getDate();
                const cells = Array.from({ length: firstDay + daysInMonth }, (_, idx) =>
                  idx < firstDay ? null : idx - firstDay + 1
                );
                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        {monthCursor.toLocaleString(undefined, { month: "long", year: "numeric" })}
                      </h2>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-icon-btn
                          onClick={() => setMonthCursor(new Date(year, month - 1, 1))}
                          className="flex h-8 w-8 items-center justify-center border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const n = new Date();
                            setMonthCursor(new Date(n.getFullYear(), n.getMonth(), 1));
                          }}
                          className="border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          data-icon-btn
                          onClick={() => setMonthCursor(new Date(year, month + 1, 1))}
                          className="flex h-8 w-8 items-center justify-center border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-slate-400">
                      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                        <div key={d} className="py-1">
                          {d}
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {(() => {
                        const now = new Date();
                        const todayY = now.getFullYear();
                        const todayM = now.getMonth();
                        const todayD = now.getDate();
                        return cells.map((day, idx) => {
                        if (!day) return <div key={`empty-${idx}`} className="h-20 rounded-[6px] bg-slate-50/40 dark:bg-[#06131c]/40" />;
                        const isToday = year === todayY && month === todayM && day === todayD;
                        const dayEvents = events.filter((ev) => {
                          const d = parseUtcTimestamp(ev.start_utc);
                          if (!d) return false;
                          return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day;
                        });
                        return (
                          <div
                            key={day}
                            className={`flex h-20 flex-col rounded-[6px] border p-1.5 text-left dark:bg-[#06131c] ${
                              isToday
                                ? "border-[#0891b2] bg-cyan-50/70 ring-1 ring-[#0891b2]/40 dark:border-[#67F5FF]/70 dark:bg-cyan-500/10"
                                : "border-slate-200 bg-slate-50/60 dark:border-white/10"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`text-[11px] font-bold ${
                                  isToday
                                    ? "inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                                    : "text-slate-700 dark:text-slate-200"
                                }`}
                              >
                                {day}
                              </span>
                              {isToday && (
                                <span className="text-[9px] font-bold uppercase tracking-wider text-[#0891b2] dark:text-[#67F5FF]">
                                  Today
                                </span>
                              )}
                            </div>
                            <div className="mt-1 space-y-0.5 overflow-hidden">
                              {dayEvents.slice(0, 2).map((ev) => (
                                <div
                                  key={ev.id}
                                  className="truncate rounded bg-[#06122E] px-1.5 py-0.5 text-[10px] font-semibold text-[#67F5FF]"
                                >
                                  {ev.title}
                                </div>
                              ))}
                              {dayEvents.length > 2 && (
                                <div className="text-[9px] font-semibold text-slate-500">
                                  +{dayEvents.length - 2} more
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      });
                      })()}
                    </div>
                  </div>
                );
              })()
            ) : (
              <>
                <h2 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">
                  Agenda ({events.length})
                </h2>
                {events.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">
                    No events scheduled yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {events.map((ev) => {
                      const myInvite = ev.attendees.find((a) => a.email === mailboxEmail);
                      const startDate = parseUtcTimestamp(ev.start_utc) ?? new Date(ev.start_utc);
                      const monthLabel = startDate.toLocaleString(undefined, { month: "short" }).toUpperCase();
                      const dayNum = startDate.getDate();
                      const repeatLabel = ev.rrule
                        .replace("FREQ=DAILY", "Daily")
                        .replace("FREQ=WEEKLY", "Weekly")
                        .replace("FREQ=MONTHLY", "Monthly")
                        .replace("FREQ=YEARLY", "Yearly");
                      return (
                        <div
                          key={ev.id}
                          className="flex flex-wrap items-center justify-between gap-4 rounded-[8px] border border-slate-200 bg-slate-50/50 p-3.5 transition hover:border-[#0891b2]/60 hover:bg-white dark:border-white/10 dark:bg-[#06131c]"
                        >
                          <div className="flex min-w-0 items-start gap-3.5">
                            <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-[8px] bg-[#06122E] text-white">
                              <span className="text-[9px] font-bold tracking-wider text-[#67F5FF]">
                                {monthLabel}
                              </span>
                              <span className="text-base font-bold leading-tight">{dayNum}</span>
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-slate-900 dark:text-white">
                                  {ev.title}
                                </span>
                                {ev.rrule && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-cyan-50 px-2.5 py-0.5 text-[10px] font-bold text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                                    <Repeat className="h-3 w-3" /> {repeatLabel}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3.5 w-3.5 text-[#0891b2]" />
                                  {formatLocalDateTime(ev.start_utc)} — {formatLocalTime(ev.end_utc)} ({Intl.DateTimeFormat().resolvedOptions().timeZone || ev.original_timezone})
                                </span>
                                {ev.location && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/70 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-white/10 dark:text-slate-200">
                                    <MapPin className="h-3 w-3" /> {ev.location}
                                  </span>
                                )}
                              </p>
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
                          </div>
                          <div className="flex items-center gap-2">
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
                              className="flex items-center gap-1 border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
