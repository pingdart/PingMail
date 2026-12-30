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
  Terminal,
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
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-cyan-500/25 bg-cyan-500/10 text-cyan-300"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isHealthy ? "bg-emerald-400" : "bg-cyan-400"
        }`}
      />
      {value ?? "checking..."}
    </span>
  );
}

export default function HomePage() {
  const [mode, setMode] = useState<WorkspaceMode>("admin");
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
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-white/10 bg-[#06131c]/85 px-6 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#00d2e6] to-[#0284c7] text-[#04151f] shadow-lg shadow-cyan-500/20">
            <Mail className="h-4 w-4 stroke-[2.5]" />
          </div>
          <span className="text-base font-bold tracking-tight text-white">PingDart Mail</span>
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] text-[#00d2e6]">
            v{health?.version ?? "0.1.0"}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <nav className="flex items-center gap-1 rounded-full border border-white/10 bg-[#0b1d29] p-1">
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
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  mode === key
                    ? "bg-[#00d2e6] text-[#04151f] shadow-sm shadow-cyan-500/30"
                    : "text-slate-300 hover:text-white"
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
              className="flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0b1d29] px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/40 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5 text-[#00d2e6]" />
              Logout
            </button>
          )}
        </div>
      </header>

      {/* Admin View */}
      {mode === "admin" && (
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-8 p-6">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Live Service Health
              </h2>
              <span className="font-mono text-[11px] text-slate-400">
                Control Plane ↔ Rust Data Plane (:8080)
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "Control Plane", value: health?.control_plane, icon: Server },
                { label: "MySQL 8", value: health?.mysql, icon: Database },
                { label: "Redis Bus", value: health?.redis, icon: RefreshCw },
                { label: "Rust Engine (:8080)", value: health?.mail_engine, icon: Globe },
              ].map(({ label, value, icon: Icon }) => (
                <div
                  key={label}
                  className="rounded-2xl border border-white/10 bg-[#0b1d29]/90 p-4 shadow-lg shadow-black/20"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
                    <Icon className="h-4 w-4 text-[#00d2e6]" />
                    {label}
                  </div>
                  <div className="mt-3">
                    <StatusBadge value={value} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {!user ? (
            <section className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0b1d29]/95 p-7 shadow-2xl shadow-black/40">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-[#00d2e6]">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h1 className="text-base font-bold text-white">Administrator Sign In</h1>
                  <p className="text-xs text-slate-400">Argon2id authenticated control plane</p>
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
                  <label className="mb-1 block text-xs font-medium text-slate-300">Email</label>
                  <input
                    type="email"
                    required
                    value={loginForm.email}
                    onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                    placeholder="admin@company.com"
                    className="w-full rounded-xl border border-white/10 bg-[#06131c] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#00d2e6]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
                  <input
                    type="password"
                    required
                    value={loginForm.password}
                    onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                    placeholder="••••••••••••"
                    className="w-full rounded-xl border border-white/10 bg-[#06131c] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#00d2e6]"
                  />
                </div>
                {loginError && <p className="text-xs text-rose-400">{loginError}</p>}
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#00d2e6] px-5 py-2.5 text-sm font-semibold text-[#04151f] shadow-md shadow-cyan-500/20 transition hover:bg-[#22e0f2]"
                >
                  Open Control Plane <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </section>
          ) : (
            <section className="space-y-8">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-2xl border border-white/10 bg-[#0b1d29]/90 p-5">
                  <div className="text-xs font-medium text-slate-400">Domains & Mailboxes</div>
                  <div className="mt-2 text-xl font-bold text-[#00d2e6]">
                    {overview
                      ? `${overview.domains_total} domains · ${overview.mailboxes_active}/${overview.mailboxes_total} active`
                      : "Loading..."}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#0b1d29]/90 p-5">
                  <div className="text-xs font-medium text-slate-400">Mail Queue (:8080)</div>
                  <div className="mt-2 text-xl font-bold text-white">
                    {overview?.queue
                      ? `Pending ${overview.queue.pending ?? 0} · DLQ ${overview.queue.dlq ?? 0}`
                      : "Engine unreachable"}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#0b1d29]/90 p-5">
                  <div className="text-xs font-medium text-slate-400">Schema & Updates</div>
                  <div className="mt-2 font-mono text-sm font-semibold text-emerald-300">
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
        <main className="mx-auto w-full max-w-5xl flex-1 p-6">
          <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="rounded-2xl border border-white/10 bg-[#0b1d29]/95 p-7 shadow-2xl shadow-black/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-[#00d2e6]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00d2e6]" />
                  P0 Bootstrap · Forward-Only MySQL 8
                </span>
                {setupCompleted && (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
                    Setup Locked
                  </span>
                )}
              </div>

              <h1 className="mt-4 text-2xl font-bold tracking-tight text-white">
                Initialize your <span className="text-[#00d2e6]">self-hosted</span> mail server.
              </h1>
              <p className="mt-2 text-sm text-slate-400">
                Runs forward-only MySQL 8 migrations under an advisory lock, provisions your
                Argon2id administrator, and permanently locks public setup.
              </p>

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
                  className="mt-6 grid gap-4 sm:grid-cols-2"
                >
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Mail Hostname
                    </label>
                    <input
                      type="text"
                      required
                      value={setupForm.mail_hostname}
                      onChange={(e) => setSetupForm({ ...setupForm, mail_hostname: e.target.value })}
                      placeholder="mail.company.com"
                      className="w-full rounded-xl border border-white/10 bg-[#06131c] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#00d2e6]"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Administrator Email
                    </label>
                    <input
                      type="email"
                      required
                      value={setupForm.admin_email}
                      onChange={(e) => setSetupForm({ ...setupForm, admin_email: e.target.value })}
                      placeholder="admin@company.com"
                      className="w-full rounded-xl border border-white/10 bg-[#06131c] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#00d2e6]"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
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
                      className="w-full rounded-xl border border-white/10 bg-[#06131c] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#00d2e6]"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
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
                      className="w-full rounded-xl border border-white/10 bg-[#06131c] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#00d2e6]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 sm:col-span-2">
                    <span className="text-xs text-cyan-300">{setupMsg ?? ""}</span>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-2 rounded-full bg-[#00d2e6] px-6 py-2.5 text-xs font-bold text-[#04151f] shadow-lg shadow-cyan-500/25 transition hover:bg-[#22e0f2]"
                    >
                      Initialize & Lock Setup <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </form>
              ) : (
                <p className="mt-5 text-sm text-slate-300">
                  Setup is complete and locked. Switch to the Admin tab to sign in.
                </p>
              )}
            </div>

            {/* Terminal-style Bootstrap Checklist matching PingNative aesthetic */}
            <div className="rounded-2xl border border-white/10 bg-[#081620] p-5 shadow-2xl shadow-black/40">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                  <span className="ml-2 flex items-center gap-1.5 font-mono text-xs text-slate-400">
                    <Terminal className="h-3.5 w-3.5 text-[#00d2e6]" />
                    pingdart-bootstrap
                  </span>
                </div>
                <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] text-[#00d2e6]">
                  P0-P6
                </span>
              </div>
              <ol className="mt-4 space-y-2.5">
                {[
                  ["OK", "Environment & Outbound Port 25 Validation"],
                  ["CFG", "Server & Mail Hostname Configuration"],
                  ["SEC", "Secret Generation (.env & Internal HMAC)"],
                  ["SQL", "Forward-Only MySQL 8 Schema Initialization"],
                  ["SYS", "Start & Verify Rust + Next.js Services"],
                  ["DNS", "DNS Setup & Admin Login"],
                ].map(([tag, step], i) => (
                  <li
                    key={step}
                    className="flex items-center gap-3 rounded-xl border border-white/5 bg-[#0b1d29]/80 px-3.5 py-2.5 text-xs"
                  >
                    <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#00d2e6]">
                      {tag}
                    </span>
                    <span className="flex-1 text-slate-200">
                      <span className="text-slate-400">Step {i + 1}:</span> {step}
                    </span>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
