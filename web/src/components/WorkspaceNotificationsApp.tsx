"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Calendar,
  CheckCheck,
  CheckSquare,
  FolderOpen,
  Mail,
  RefreshCw,
  Settings,
  Trash2,
} from "lucide-react";
import { formatLocalDateTime } from "@/lib/date-utils";

interface NotificationItem {
  id: string;
  app_key: string;
  event_type: string;
  title: string;
  body: string | null;
  link_url: string | null;
  is_read: boolean;
  created_at: string;
}

interface NotificationPrefs {
  in_app_enabled: boolean;
  email_digest_enabled: boolean;
  calendar_reminders: boolean;
  task_reminders: boolean;
  mail_alerts: boolean;
}

function appIcon(appKey: string) {
  switch (appKey) {
    case "mail":
      return Mail;
    case "calendar":
      return Calendar;
    case "tasks":
      return CheckSquare;
    case "drive":
      return FolderOpen;
    default:
      return Bell;
  }
}

export function WorkspaceNotificationsApp({
  onUnreadChange,
}: {
  onUnreadChange?: (count: number) => void;
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    in_app_enabled: true,
    email_digest_enabled: false,
    calendar_reminders: true,
    task_reminders: true,
    mail_alerts: true,
  });
  const [filter, setFilter] = useState<"all" | "unread" | "mail" | "calendar" | "tasks">("all");
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/workspace/notifications").then((r) => r.json());
      if (res?.success) {
        setNotifications(res.data.notifications);
        setPrefs(res.data.preferences);
        onUnreadChange?.(res.data.unread_count);
      }
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange]);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (id: string) => {
    await fetch("/api/v1/workspace/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    await load();
  };

  const markAllRead = async () => {
    await fetch("/api/v1/workspace/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mark_all: true }),
    });
    setStatus("All notifications marked as read.");
    await load();
  };

  const clearRead = async () => {
    await fetch("/api/v1/workspace/notifications", { method: "DELETE" });
    setStatus("Cleared read notifications.");
    await load();
  };

  const sendTestAlert = async () => {
    const res = await fetch("/api/v1/workspace/notifications", {
      method: "POST",
    }).then((r) => r.json());
    setStatus(
      res?.data?.sent
        ? "Test notification created."
        : "In-app notifications are currently disabled in preferences."
    );
    await load();
  };

  const savePrefs = async (next: NotificationPrefs) => {
    setPrefs(next);
    await fetch("/api/v1/workspace/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferences: next }),
    });
    setStatus("Notification preferences saved.");
  };

  const filtered = notifications.filter((n) => {
    if (filter === "unread") return !n.is_read;
    if (filter === "all") return true;
    return n.app_key === filter;
  });

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Notifications Center
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real-time alerts across Mail, Calendar, Tasks, and Drive ·{" "}
            <strong>{unreadCount}</strong> unread
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {process.env.NODE_ENV !== "production" && (
            <button
              type="button"
              onClick={sendTestAlert}
              className="flex items-center gap-1.5 border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
            >
              <Bell className="h-3.5 w-3.5 text-[#0891b2]" /> Send Test Alert
            </button>
          )}
          <button
            type="button"
            onClick={clearRead}
            className="flex items-center gap-1.5 border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear Read
          </button>
          <button
            type="button"
            onClick={markAllRead}
            className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            <CheckCheck className="h-4 w-4" />
            Mark All Read
          </button>
        </div>
      </div>

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
          {(
            [
              ["all", "All"],
              ["unread", `Unread (${unreadCount})`],
              ["mail", "Mail"],
              ["calendar", "Calendar"],
              ["tasks", "Tasks"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`px-3.5 py-1 text-xs font-semibold transition ${
                filter === k
                  ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={load}
          className="flex items-center gap-1.5 border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Bell className="h-4 w-4 text-[#0891b2]" />
              Recent Activity ({filtered.length})
            </h2>
            {loading ? (
              <p className="py-8 text-center text-xs text-slate-500">Loading notifications...</p>
            ) : filtered.length === 0 ? (
              <div className="py-10 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-white/5">
                  <Bell className="h-5 w-5" />
                </div>
                <p className="mt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  You are all caught up.
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {process.env.NODE_ENV !== "production"
                    ? <>Click &ldquo;Send Test Alert&rdquo; above to test live notifications.</>
                    : "New mail, calendar, and task alerts will appear here."}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filtered.map((n) => {
                  const Icon = appIcon(n.app_key);
                  return (
                    <div
                      key={n.id}
                      className={`flex items-start justify-between gap-3 rounded-[8px] border p-3.5 transition ${
                        !n.is_read
                          ? "border-[#0891b2]/40 bg-cyan-50/40 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                          : "border-slate-200 bg-slate-50/50 dark:border-white/10 dark:bg-[#06131c]"
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#06122E] text-[#67F5FF]">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {n.title}
                            </span>
                            <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:bg-white/10 dark:text-cyan-200">
                              {n.app_key}
                            </span>
                            {!n.is_read && (
                              <span className="h-2 w-2 rounded-full bg-[#0891b2]" />
                            )}
                          </div>
                          {n.body && (
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              {n.body}
                            </p>
                          )}
                          <p className="mt-1 font-mono text-[10px] text-slate-400">
                            {formatLocalDateTime(n.created_at)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {!n.is_read && (
                          <button
                            type="button"
                            data-card-btn
                            onClick={() => markRead(n.id)}
                            className="!h-8 !min-h-0 !rounded-[5px] border border-slate-200 bg-white px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
                          >
                            Mark read
                          </button>
                        )}
                        <button
                          type="button"
                          data-icon-btn
                          onClick={async () => {
                            await fetch(
                              `/api/v1/workspace/notifications?id=${encodeURIComponent(n.id)}`,
                              { method: "DELETE" }
                            );
                            await load();
                          }}
                          className="flex !h-8 !w-8 !min-h-0 items-center justify-center !rounded-[5px] border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Settings className="h-4 w-4 text-[#0891b2]" />
            Alert Preferences
          </h2>
          <div className="space-y-3 text-xs">
            {(
              [
                ["in_app_enabled", "In-app notifications"],
                ["calendar_reminders", "Calendar event & invite alerts"],
                ["task_reminders", "Task assignment & due reminders"],
                ["mail_alerts", "New email alerts"],
                ["email_digest_enabled", "Daily activity digest email"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 dark:border-white/10 dark:bg-[#06131c]"
              >
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {label}
                </span>
                <input
                  type="checkbox"
                  checked={prefs[key]}
                  onChange={(e) => savePrefs({ ...prefs, [key]: e.target.checked })}
                  className="h-4 w-4 accent-[#0891b2]"
                />
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
