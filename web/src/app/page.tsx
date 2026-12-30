"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Server,
  Globe,
  RefreshCw,
  CheckCircle2,
  Mail,
  LogOut,
  Database,
  Lock,
  ArrowRight,
  Sun,
  Moon,
} from "lucide-react";
import { DomainManager } from "@/components/DomainManager";
import { LicensePanel } from "@/components/LicensePanel";
import { MailboxQuotaPanel } from "@/components/MailboxQuotaPanel";
import { MailboxRoutingPanel } from "@/components/MailboxRoutingPanel";
import { SystemOpsPanel } from "@/components/SystemOpsPanel";
import { WebmailClient } from "@/components/WebmailClient";

type WorkspaceMode = "admin" | "webmail" | "setup";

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

function StatusBadge({ value }: { value?: string }) {
  const isHealthy = value === "healthy";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${
        isHealthy
          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "border-slate-200 bg-slate-100 text-slate-600 dark:border-cyan-500/25 dark:bg-cyan-500/10 dark:text-cyan-300"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isHealthy ? "bg-emerald-500" : "bg-slate-400 dark:bg-cyan-400"
        }`}
      />
      {value ?? "checking..."}
    </span>
  );
}

export default function HomePage() {
  const [mode, setMode] = useState<WorkspaceMode>("admin");
  const [darkMode, setDarkMode] = useState(false);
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

  useEffect(() => {
    const saved = localStorage.getItem("pingdart_theme");
    if (saved === "dark") {
      setDarkMode(true);
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, []);

  const toggleTheme = () => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      localStorage.setItem("pingdart_theme", next ? "dark" : "light");
      return next;
    });
  };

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
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-5 dark:border-white/10 dark:bg-[#06131c]/90 dark:backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-600 text-white dark:bg-[#00d2e6] dark:text-[#04151f]">
            <Mail className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
            PingDart Mail
          </span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-cyan-500/10 dark:text-[#00d2e6]">
            v{health?.version ?? "0.1.0"}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <nav className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#0b1d29]">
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
                    ? "bg-white text-slate-900 shadow-sm dark:bg-[#00d2e6] dark:text-[#04151f]"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <button
            onClick={toggleTheme}
            title={darkMode ? "Switch to Light theme" : "Switch to Dark theme"}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-300"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {user && (
            <button
              onClick={async () => {
                await fetch("/api/v1/auth/logout", { method: "POST" });
                setUser(null);
                setOverview(null);
                setUpdates(null);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          )}
        </div>
      </header>

      {/* Admin View */}
      {mode === "admin" && (
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-6">
          <section>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Live Service Health
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "Control Plane", value: health?.control_plane, icon: Server },
                { label: "MySQL 8", value: health?.mysql, icon: Database },
                { label: "Redis Bus", value: health?.redis, icon: RefreshCw },
                { label: "Rust Engine (:8080)", value: health?.mail_engine, icon: Globe },
              ].map(({ label, value, icon: Icon }) => (
                <div
                  key={label}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <Icon className="h-4 w-4 text-cyan-600 dark:text-[#00d2e6]" />
                    {label}
                  </div>
                  <div className="mt-2.5">
                    <StatusBadge value={value} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {!user ? (
            <section className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-50 text-cyan-600 dark:bg-cyan-500/15 dark:text-[#00d2e6]">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h1 className="text-base font-semibold">Administrator Sign In</h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Argon2id authenticated control plane
                  </p>
                </div>
              </div>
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
                className="mt-5 space-y-3"
              >
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    value={loginForm.email}
                    onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                    placeholder="admin@company.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={loginForm.password}
                    onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                    placeholder="••••••••••••"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                {loginError && <p className="text-xs text-rose-600 dark:text-rose-400">{loginError}</p>}
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700 dark:bg-[#00d2e6] dark:text-[#04151f]"
                >
                  Sign In <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </section>
          ) : (
            <section className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Domains & Mailboxes
                  </div>
                  <div className="mt-2 text-lg font-semibold text-cyan-700 dark:text-[#00d2e6]">
                    {overview
                      ? `${overview.domains_total} domains · ${overview.mailboxes_active}/${overview.mailboxes_total} active`
                      : "Loading..."}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Mail Queue (:8080)
                  </div>
                  <div className="mt-2 text-lg font-semibold">
                    {overview?.queue
                      ? `Pending ${overview.queue.pending ?? 0} · DLQ ${overview.queue.dlq ?? 0}`
                      : "Engine unreachable"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Schema & Updates
                  </div>
                  <div className="mt-2 font-mono text-sm font-medium text-emerald-700 dark:text-emerald-300">
                    {updates?.current_migration ?? "0001_initial_baseline"} ·{" "}
                    {updates?.active_update ? updates.active_update.state : "Idle"}
                  </div>
                </div>
              </div>
              <DomainManager />
              <MailboxRoutingPanel />
              <MailboxQuotaPanel />
              <LicensePanel />
              <SystemOpsPanel />
            </section>
          )}
        </main>
      )}

      {/* Webmail View */}
      {mode === "webmail" && <WebmailClient />}

      {/* Setup Wizard View */}
      {mode === "setup" && (
        <main className="mx-auto w-full max-w-3xl flex-1 p-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-lg font-semibold">Setup Wizard — P0 Bootstrap</h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Forward-only MySQL 8 migrations, Argon2id admin creation, and irreversible setup lock.
                </p>
              </div>
              {setupCompleted && (
                <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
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
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Mail Hostname
                  </label>
                  <input
                    type="text"
                    required
                    value={setupForm.mail_hostname}
                    onChange={(e) => setSetupForm({ ...setupForm, mail_hostname: e.target.value })}
                    placeholder="mail.company.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Administrator Email
                  </label>
                  <input
                    type="email"
                    required
                    value={setupForm.admin_email}
                    onChange={(e) => setSetupForm({ ...setupForm, admin_email: e.target.value })}
                    placeholder="admin@company.com"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={setupForm.admin_display_name}
                    onChange={(e) =>
                      setSetupForm({ ...setupForm, admin_display_name: e.target.value })
                    }
                    placeholder="Administrator"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Admin Password (12+ chars)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={12}
                    value={setupForm.admin_password}
                    onChange={(e) =>
                      setSetupForm({ ...setupForm, admin_password: e.target.value })
                    }
                    placeholder="••••••••••••"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div className="flex items-center justify-between pt-2 sm:col-span-2">
                  <span className="text-xs text-cyan-700 dark:text-cyan-300">{setupMsg ?? ""}</span>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-700 dark:bg-[#00d2e6] dark:text-[#04151f]"
                  >
                    Initialize & Lock Setup <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
            ) : (
              <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
                Setup is complete and locked. Switch to the Admin tab to sign in.
              </p>
            )}

            <ol className="mt-6 space-y-2 text-xs">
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
                  className="flex items-center gap-2.5 rounded-lg border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-white/5 dark:bg-[#06131c]/60"
                >
                  <CheckCircle2 className="h-4 w-4 text-cyan-600 dark:text-[#00d2e6]" />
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
