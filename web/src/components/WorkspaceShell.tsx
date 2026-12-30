"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Bell,
  Calendar,
  CheckSquare,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  LayoutGrid,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Moon,
  Sparkles,
  Sun,
  Users,
} from "lucide-react";
import { WebmailClient } from "./WebmailClient";
import { WorkspaceCalendarApp } from "./WorkspaceCalendarApp";
import { WorkspaceContactsApp } from "./WorkspaceContactsApp";
import { WorkspaceDriveApp } from "./WorkspaceDriveApp";
import { WorkspaceNotificationsApp } from "./WorkspaceNotificationsApp";
import { WorkspaceTasksApp } from "./WorkspaceTasksApp";

export type WorkspaceAppRoute =
  | "overview"
  | "mail"
  | "contacts"
  | "calendar"
  | "tasks"
  | "drive"
  | "notifications";

interface WorkspaceSessionData {
  mailbox: {
    id: string;
    domain_id: string;
    email: string;
    display_name: string;
  };
  edition: "free" | "basic" | "pro";
  entitled_apps: string[];
  enabled_apps: string[];
  unread_notifications: number;
}

const LAUNCHER_APPS = [
  { key: "mail", label: "Mail", href: "/workspace/mail", Icon: Mail, phase: 1 },
  { key: "contacts", label: "Contacts", href: "/workspace/contacts", Icon: Users, phase: 1 },
  { key: "calendar", label: "Calendar", href: "/workspace/calendar", Icon: Calendar, phase: 1 },
  { key: "tasks", label: "Tasks", href: "/workspace/tasks", Icon: CheckSquare, phase: 1 },
  { key: "notifications", label: "Alerts", href: "/workspace/notifications", Icon: Bell, phase: 1 },
  { key: "drive", label: "Drive", href: "/workspace/drive", Icon: FolderOpen, phase: 1 },
  { key: "chat", label: "Team Chat", href: "#", Icon: MessageSquare, phase: 2 },
  { key: "invoices", label: "Invoices", href: "#", Icon: FileText, phase: 2 },
  { key: "ai", label: "AI Assistant", href: "#", Icon: Sparkles, phase: 2 },
] as const;

export function WorkspaceShell({ activeApp }: { activeApp: WorkspaceAppRoute }) {
  const [session, setSession] = useState<WorkspaceSessionData | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/workspace/session")
        .then((r) => r.json())
        .catch(() => null);
      if (res?.success) {
        setSession(res.data);
        setUnreadCount(Number(res.data.unread_notifications ?? 0));
        try {
          window.sessionStorage.setItem("pingdart_webmail_email", res.data.mailbox.email);
        } catch {
          // ignore
        }
      } else {
        setSession(null);
        try {
          window.sessionStorage.removeItem("pingdart_webmail_email");
        } catch {
          // ignore
        }
      }
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (!session) return;
    const es = new EventSource("/api/v1/workspace/notifications/stream");
    es.addEventListener("unread", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        setUnreadCount(Number(data.unread_count ?? 0));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [session]);

  const toggleTheme = () => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  };

  const handleLogout = async () => {
    await fetch("/api/v1/mail/auth/logout", { method: "POST" });
    setSession(null);
    try {
      window.sessionStorage.removeItem("pingdart_webmail_email");
    } catch {
      // ignore
    }
  };

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] text-white">
        <div className="flex items-center gap-3 text-sm font-semibold text-cyan-200">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-300 border-t-transparent" />
          Loading PingMail Workspace...
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] px-6 py-10 text-white">
        <div className="w-full max-w-md rounded-[12px] bg-white p-8 text-slate-900 shadow-2xl">
          <div className="flex flex-col items-center text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-[10px] bg-[#06122E]">
              <img src="/logo.png" alt="PingMail" className="h-8 w-8 object-contain" />
            </div>
            <h1 className="mt-3 text-lg font-bold text-[#06122E]">PingMail Workspace</h1>
            <p className="mt-1 text-xs text-slate-500">
              Sign in once to access Mail, Contacts, Calendar, and Tasks.
            </p>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLoginError(null);
              const res = await fetch("/api/v1/mail/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(loginForm),
              }).then((r) => r.json());
              if (res?.success) {
                setLoginForm({ email: "", password: "" });
                await loadSession();
              } else {
                setLoginError(res?.error?.message ?? "Sign in failed.");
              }
            }}
            className="mt-6 space-y-4"
          >
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Mailbox Email
              </label>
              <input
                type="email"
                required
                value={loginForm.email}
                onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                placeholder="you@company.com"
                className="w-full border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-[#0891b2]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  placeholder="••••••••••••"
                  className="w-full border border-slate-200 bg-slate-50 px-3.5 pr-10 text-sm outline-none focus:border-[#0891b2]"
                />
                <button
                  type="button"
                  data-icon-btn
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-3 text-slate-400"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            {loginError && <p className="text-xs font-medium text-rose-600">{loginError}</p>}
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 bg-gradient-to-r from-[#0891b2] via-[#0a4d7c] to-[#06122E] px-4 py-2.5 text-sm font-semibold text-white"
            >
              Open Workspace <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f1f5f9] dark:bg-[#06131c]">
      {/* Unified Workspace Header */}
      <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md dark:border-white/10 dark:bg-[#06131c]/95 md:px-6">
        <div className="flex items-center gap-3">
          <div className="relative">
            <button
              type="button"
              data-icon-btn
              onClick={() => setLauncherOpen((v) => !v)}
              title="PingMail App Launcher"
              className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#06122E] text-[#67F5FF] shadow-xs transition hover:bg-[#0c214e]"
            >
              <LayoutGrid className="h-5 w-5" />
            </button>

            {launcherOpen && (
              <div className="absolute left-0 top-12 z-50 w-72 rounded-[12px] border border-slate-200 bg-white p-4 shadow-xl dark:border-white/10 dark:bg-[#0b1d29]">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-cyan-200">
                    PingMail Apps
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-white/10 dark:text-white">
                    {session.edition}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {LAUNCHER_APPS.map(({ key, label, href, Icon, phase }) => {
                    const enabled =
                      phase === 1 && session.enabled_apps.includes(key);
                    const locked = phase === 1 && !enabled;
                    return phase === 2 ? (
                      <div
                        key={key}
                        className="flex flex-col items-center gap-1 rounded-[8px] border border-dashed border-slate-200 p-2.5 opacity-45 dark:border-white/10"
                      >
                        <Icon className="h-5 w-5 text-slate-400" />
                        <span className="text-[10px] font-semibold text-slate-500">
                          {label}
                        </span>
                      </div>
                    ) : (
                      <Link
                        key={key}
                        href={href}
                        onClick={() => setLauncherOpen(false)}
                        className={`relative flex flex-col items-center gap-1 rounded-[8px] p-2.5 text-center transition ${
                          activeApp === key
                            ? "bg-[#06122E] text-[#67F5FF]"
                            : "hover:bg-slate-100 dark:hover:bg-white/10"
                        }`}
                      >
                        {locked && (
                          <Lock className="absolute right-1.5 top-1.5 h-3 w-3 text-amber-500" />
                        )}
                        <Icon className="h-5 w-5" />
                        <span className="text-[11px] font-semibold">{label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <Link href="/workspace" className="flex items-center gap-2">
            <img src="/logo.png" alt="PingMail" className="h-7 w-7 object-contain" />
            <span className="text-sm font-bold text-[#06122E] dark:text-white">
              PingMail Workspace
            </span>
          </Link>

          <nav className="ml-4 hidden items-center gap-1 md:flex">
            {(
              [
                ["mail", "Mail", "/workspace/mail"],
                ["contacts", "Contacts", "/workspace/contacts"],
                ["calendar", "Calendar", "/workspace/calendar"],
                ["tasks", "Tasks", "/workspace/tasks"],
                ["drive", "Drive", "/workspace/drive"],
              ] as const
            ).map(([key, label, href]) => (
              <Link
                key={key}
                href={href}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeApp === key
                    ? "bg-[#06122E] text-[#67F5FF]"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 sm:inline-flex dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
            {session.mailbox.email}
          </span>
          <Link
            href="/workspace/notifications"
            className="relative flex h-[40px] w-[40px] items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                {unreadCount}
              </span>
            )}
          </Link>
          <button
            type="button"
            data-icon-btn
            onClick={toggleTheme}
            className="flex h-[40px] w-[40px] items-center justify-center border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      {/* Active Workspace App */}
      <main className="flex min-h-0 flex-1 flex-col">
        {activeApp === "overview" && (
          <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                Welcome, {session.mailbox.display_name || session.mailbox.email}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Launch any PingMail Workspace application below. Current plan:{" "}
                <strong className="uppercase">{session.edition}</strong>.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {LAUNCHER_APPS.filter((a) => a.phase === 1).map(
                ({ key, label, href, Icon }) => {
                  const enabled = session.enabled_apps.includes(key);
                  return (
                    <Link
                      key={key}
                      href={href}
                      className="flex items-center justify-between rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-[#0891b2] dark:border-white/10 dark:bg-[#0b1d29]"
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-[#06122E] text-[#67F5FF]">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="text-sm font-bold text-slate-900 dark:text-white">
                            {label}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {enabled ? "Available" : "Requires Basic+"}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400" />
                    </Link>
                  );
                }
              )}
            </div>
          </div>
        )}

        {activeApp === "mail" && (
          <WebmailClient
            embeddedInWorkspace
            darkMode={darkMode}
            onToggleTheme={toggleTheme}
          />
        )}

        {activeApp === "contacts" && <WorkspaceContactsApp />}
        {activeApp === "calendar" && (
          <WorkspaceCalendarApp mailboxEmail={session.mailbox.email} />
        )}
        {activeApp === "tasks" && <WorkspaceTasksApp />}
        {activeApp === "drive" && <WorkspaceDriveApp />}
        {activeApp === "notifications" && (
          <WorkspaceNotificationsApp onUnreadChange={setUnreadCount} />
        )}
      </main>
    </div>
  );
}
