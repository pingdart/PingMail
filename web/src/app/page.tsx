"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Inbox,
  Send,
  FileText,
  Archive,
  ShieldAlert,
  Trash2,
  Server,
  Globe,
  RefreshCw,
  CheckCircle2,
  Mail,
  LogOut,
  Database,
  Lock,
} from "lucide-react";
import { DomainManager } from "@/components/DomainManager";
import { MailboxQuotaPanel } from "@/components/MailboxQuotaPanel";
import { MailboxRoutingPanel } from "@/components/MailboxRoutingPanel";

type WorkspaceMode = "admin" | "webmail" | "setup";
type FolderKey = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash";

interface HealthData {
  control_plane: string;
  mysql: string;
  redis: string;
  mail_engine: string;
  version: string;
}

interface OverviewData {
  domains_total: number;
  mailboxes_total: number;
  mailboxes_active: number;
  queue: { pending?: number; delivering?: number; dlq?: number } | null;
  migrations: { version: string; status: string; applied_at: string }[];
}

interface UpdateData {
  current_version: string;
  current_migration: string | null;
  active_update: { target_version: string; state: string } | null;
}

interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  roles: string[];
}

const FOLDERS: { key: FolderKey; label: string; icon: typeof Inbox }[] = [
  { key: "inbox", label: "Inbox", icon: Inbox },
  { key: "sent", label: "Sent", icon: Send },
  { key: "drafts", label: "Drafts", icon: FileText },
  { key: "archive", label: "Archive", icon: Archive },
  { key: "spam", label: "Spam", icon: ShieldAlert },
  { key: "trash", label: "Trash", icon: Trash2 },
];

export default function HomePage() {
  const [mode, setMode] = useState<WorkspaceMode>("admin");
  const [folder, setFolder] = useState<FolderKey>("inbox");
  const [health, setHealth] = useState<HealthData | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [updates, setUpdates] = useState<UpdateData | null>(null);
  const [setupCompleted, setSetupCompleted] = useState<boolean | null>(null);

  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [loginError, setLoginError] = useState<string | null>(null);

  const [setupForm, setSetupForm] = useState({
    mail_hostname: "mail.company.com",
    admin_email: "admin@company.com",
    admin_display_name: "Administrator",
    admin_password: "",
  });
  const [setupMsg, setSetupMsg] = useState<string | null>(null);

  const loadProtectedData = useCallback(async () => {
    const meRes = await fetch("/api/v1/auth/me").then((r) => r.json()).catch(() => null);
    if (meRes?.success) {
      setUser(meRes.data.user);
      const [ovRes, upRes] = await Promise.all([
        fetch("/api/v1/admin/overview").then((r) => r.json()).catch(() => null),
        fetch("/api/v1/system/updates").then((r) => r.json()).catch(() => null),
      ]);
      if (ovRes?.success) setOverview(ovRes.data);
      if (upRes?.success) setUpdates(upRes.data);
    } else {
      setUser(null);
      setOverview(null);
      setUpdates(null);
    }
  }, []);

  useEffect(() => {
    fetch("/api/v1/server/health")
      .then((r) => r.json())
      .then((res) => {
        if (res?.success) setHealth(res.data);
      })
      .catch(() => {});

    fetch("/api/v1/setup")
      .then((r) => r.json())
      .then((res) => {
        if (res?.success) {
          setSetupCompleted(Boolean(res.data.setup_completed));
          if (!res.data.setup_completed) {
            setMode("setup");
          }
        }
      })
      .catch(() => {});

    loadProtectedData();
  }, [loadProtectedData]);

  return (
    <div className="flex min-h-screen flex-col">
      {/* Top Bar */}
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Mail className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight">PingDart Mail</span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            v{health?.version ?? "0.1.0"}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <nav className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                ["admin", "Admin"],
                ["webmail", "Webmail"],
                ["setup", "Setup"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setMode(key)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  mode === key
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {user && (
            <button
              onClick={async () => {
                await fetch("/api/v1/auth/logout", { method: "POST" });
                setUser(null);
                setOverview(null);
                setUpdates(null);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          )}
        </div>
      </header>

      {/* Admin View */}
      {mode === "admin" && (
        <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 p-6">
          {/* Live Service Health */}
          <section>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Live Service Health
            </h2>
            <div className="grid gap-4 sm:grid-cols-4">
              {[
                { label: "Control Plane", value: health?.control_plane, icon: Server },
                { label: "MySQL 8", value: health?.mysql, icon: Database },
                { label: "Redis", value: health?.redis, icon: RefreshCw },
                { label: "Rust Engine (:8080)", value: health?.mail_engine, icon: Globe },
              ].map(({ label, value, icon: Icon }) => (
                <div
                  key={label}
                  className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                    <Icon className="h-4 w-4 text-indigo-500" />
                    {label}
                  </div>
                  <div className="mt-2 text-base font-semibold capitalize">
                    {value ?? "checking..."}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {!user ? (
            <section className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-indigo-500" />
                <h1 className="text-base font-semibold">Administrator Sign In</h1>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Sign in with your Argon2id administrator credentials to view cluster metrics and updates.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setLoginError(null);
                  const res = await fetch("/api/v1/auth/login", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(loginForm),
                  });
                  const data = await res.json();
                  if (data.success) {
                    setLoginForm({ email: "", password: "" });
                    await loadProtectedData();
                  } else {
                    setLoginError(data.error?.message ?? "Login failed.");
                  }
                }}
                className="mt-4 space-y-3"
              >
                <input
                  type="email"
                  required
                  value={loginForm.email}
                  onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                  placeholder="admin@company.com"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="password"
                  required
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  placeholder="Password"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                {loginError && <p className="text-xs text-rose-500">{loginError}</p>}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                >
                  Sign In
                </button>
              </form>
            </section>
          ) : (
            <section className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs font-medium text-slate-500">Domains / Mailboxes</div>
                  <div className="mt-2 text-lg font-semibold">
                    {overview ? `${overview.domains_total} domains · ${overview.mailboxes_active}/${overview.mailboxes_total} active` : "Loading..."}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs font-medium text-slate-500">Mail Queue (:8080)</div>
                  <div className="mt-2 text-lg font-semibold">
                    {overview?.queue
                      ? `Pending: ${overview.queue.pending ?? 0} · DLQ: ${overview.queue.dlq ?? 0}`
                      : "Engine unreachable"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs font-medium text-slate-500">Schema & Updates</div>
                  <div className="mt-2 text-sm font-semibold">
                    {updates?.current_migration ?? "No migrations"} ·{" "}
                    {updates?.active_update ? updates.active_update.state : "Idle"}
                  </div>
                </div>
              </div>
              <DomainManager />
              <MailboxRoutingPanel />
              <MailboxQuotaPanel />
            </section>
          )}
        </main>
      )}

      {/* Webmail View */}
      {mode === "webmail" && (
        <div className="grid flex-1 grid-cols-1 md:grid-cols-[220px_1fr]">
          <aside className="border-r border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <ul className="space-y-1">
              {FOLDERS.map(({ key, label, icon: Icon }) => (
                <li key={key}>
                  <button
                    onClick={() => setFolder(key)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                      folder === key
                        ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
          <main className="flex flex-col items-center justify-center bg-slate-50 p-8 text-center dark:bg-slate-950">
            <Mail className="h-8 w-8 text-slate-400" />
            <h2 className="mt-3 text-sm font-semibold capitalize">{folder}</h2>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Webmail message APIs will connect here in P2/P3 once domains and mailboxes are provisioned.
            </p>
          </main>
        </div>
      )}

      {/* Setup Wizard View */}
      {mode === "setup" && (
        <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 p-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-lg font-semibold">Setup Wizard — P0 Bootstrap</h1>
                <p className="mt-1 text-sm text-slate-500">
                  Forward-only MySQL 8 migrations, Argon2id admin creation, and irreversible setup lock.
                </p>
              </div>
              {setupCompleted && (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  Setup Locked
                </span>
              )}
            </div>

            {!setupCompleted ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSetupMsg(null);
                  const res = await fetch("/api/v1/setup", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(setupForm),
                  });
                  const data = await res.json();
                  if (data.success) {
                    setSetupCompleted(true);
                    setSetupMsg("Installation completed and locked.");
                  } else {
                    setSetupMsg(data.error?.message ?? "Setup failed.");
                  }
                }}
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  value={setupForm.mail_hostname}
                  onChange={(e) => setSetupForm({ ...setupForm, mail_hostname: e.target.value })}
                  placeholder="Mail Hostname (mail.company.com)"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="email"
                  required
                  value={setupForm.admin_email}
                  onChange={(e) => setSetupForm({ ...setupForm, admin_email: e.target.value })}
                  placeholder="Admin Email"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="text"
                  required
                  value={setupForm.admin_display_name}
                  onChange={(e) => setSetupForm({ ...setupForm, admin_display_name: e.target.value })}
                  placeholder="Display Name"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="password"
                  required
                  minLength={12}
                  value={setupForm.admin_password}
                  onChange={(e) => setSetupForm({ ...setupForm, admin_password: e.target.value })}
                  placeholder="Admin Password (min 12 chars)"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <div className="flex items-center justify-between sm:col-span-2">
                  <span className="text-xs text-slate-500">{setupMsg ?? ""}</span>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    Initialize & Lock Setup
                  </button>
                </div>
              </form>
            ) : (
              <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
                Setup is complete and locked. Switch to the Admin tab to sign in.
              </p>
            )}

            <ol className="mt-6 space-y-2 text-sm">
              {[
                "Environment & Outbound Port 25 Validation",
                "Server & Mail Hostname Configuration",
                "Secure Secret Generation (.env & Internal HMAC)",
                "Forward-Only MySQL 8 Schema Initialization",
                "Start & Verify Rust + Next.js Services",
                "DNS Setup & Admin Login",
              ].map((step, i) => (
                <li
                  key={step}
                  className="flex items-center gap-3 rounded-lg border border-slate-100 px-4 py-2.5 dark:border-slate-800"
                >
                  <CheckCircle2 className="h-4 w-4 text-indigo-500" />
                  <span className="font-medium">
                    Step {i + 1}: {step}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </main>
      )}
    </div>
  );
}
