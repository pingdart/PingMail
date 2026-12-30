"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, Settings } from "lucide-react";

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
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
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

  const savePrefs = async (next: NotificationPrefs) => {
    setPrefs(next);
    await fetch("/api/v1/workspace/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferences: next }),
    });
    setStatus("Notification preferences saved.");
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Notifications Center
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real-time alerts across Mail, Calendar, and Tasks.
          </p>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
        >
          <CheckCheck className="h-4 w-4" />
          Mark All Read
        </button>
      </div>

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Bell className="h-4 w-4 text-[#0891b2]" />
              Recent Activity ({notifications.length})
            </h2>
            {loading ? (
              <p className="text-xs text-slate-500">Loading notifications...</p>
            ) : notifications.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                You are all caught up. No notifications yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-white/10">
                {notifications.map((n) => (
                  <li
                    key={n.id}
                    className={`flex items-start justify-between gap-3 py-3 ${
                      !n.is_read ? "bg-cyan-50/40 px-3 -mx-3 rounded-[8px] dark:bg-cyan-500/5" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-white/10 dark:text-cyan-200">
                          {n.app_key}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {n.title}
                        </span>
                      </div>
                      {n.body && (
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                          {n.body}
                        </p>
                      )}
                      <p className="mt-1 font-mono text-[10px] text-slate-400">
                        {n.created_at}
                      </p>
                    </div>
                    {!n.is_read && (
                      <button
                        type="button"
                        onClick={() => markRead(n.id)}
                        className="shrink-0 border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                      >
                        Mark read
                      </button>
                    )}
                  </li>
                ))}
              </ul>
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
                className="flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-slate-100 px-3 py-2.5 dark:border-white/10"
              >
                <span className="font-medium text-slate-700 dark:text-slate-200">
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
