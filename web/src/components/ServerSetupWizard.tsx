"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Lock,
  RefreshCw,
  Rocket,
  Server,
  Shield,
  Wifi,
} from "lucide-react";

interface PreflightData {
  os_platform: string;
  os_arch: string;
  hostname?: string;
  pkg_manager: string;
  cpu_cores?: number;
  total_mem_mb: number;
  disk_free_gb?: number | null;
  ssh_port: number;
  ports: Record<string, { listening: boolean }>;
  services: {
    mysql: boolean;
    mysql_running: boolean;
    redis: boolean;
    redis_running: boolean;
    clamav: boolean;
    clamav_running: boolean;
    caddy: boolean;
    caddy_running: boolean;
    firewall: boolean;
    firewall_running: boolean;
  };
  setup_state?: {
    steps?: Record<string, { status: string; detail?: string | null; updated_at?: string }>;
    interrupted?: boolean;
    updated_at?: string | null;
  };
}

interface ServerSetupWizardProps {
  setupCompleted: boolean;
  onCompleted: () => void;
  onGoToAdmin: () => void;
}

const WIZARD_STEPS = [
  { key: "preflight", short: "System Preflight", full: "System Preflight & Ports", icon: Wifi },
  { key: "mysql", short: "MySQL Configuration", full: "MySQL Detection & Dual Databases", icon: Database },
  { key: "services", short: "Required Services", full: "Redis, ClamAV, Firewall & Caddy", icon: Shield },
  { key: "mailforge", short: "MailForge Config", full: "Environment Files & Rust Health", icon: Server },
  { key: "bootstrap", short: "Admin Bootstrap", full: "First Admin, Tenant & Primary Domain", icon: Rocket },
];

function getOrCreateSessionId(): string {
  if (typeof window === "undefined") return "ssr-session";
  const existing =
    window.localStorage.getItem("pingmail_setup_session_id") ??
    window.sessionStorage.getItem("pingmail_setup_session_id");
  if (existing && existing.length >= 8) return existing;
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  window.localStorage.setItem("pingmail_setup_session_id", generated);
  window.sessionStorage.setItem("pingmail_setup_session_id", generated);
  return generated;
}

export function ServerSetupWizard({
  setupCompleted,
  onCompleted,
  onGoToAdmin,
}: ServerSetupWizardProps) {
  const [activeStep, setActiveStep] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [helperEnabled, setHelperEnabled] = useState(false);
  const [helperReason, setHelperReason] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<PreflightData | null>(null);
  const [mailforgeHealthy, setMailforgeHealthy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionId] = useState<string>(() => getOrCreateSessionId());

  // Step 2: MySQL config (passwords stay in local state, never returned by API)
  const [mysqlConfirm, setMysqlConfirm] = useState(false);
  const [mysqlForm, setMysqlForm] = useState({
    mysql_host: "127.0.0.1",
    mailforge_db: "mailforge_db",
    web_db: "pingmail_web",
    mailforge_user: "mailforge_app",
    web_user: "pingmail_web",
    mailforge_password: "",
    web_password: "",
  });

  // Step 3: Services & Firewall confirmation
  const [servicesConfirm, setServicesConfirm] = useState(false);

  // Step 4: MailForge env config
  const [envConfirm, setEnvConfirm] = useState(false);
  const [mailHost, setMailHost] = useState("mail.dev.pingdart.com");
  const [redisUrl, setRedisUrl] = useState("redis://127.0.0.1:6379/0");

  // Step 5: Admin Bootstrap
  const [bootstrapForm, setBootstrapForm] = useState({
    admin_email: "admin@dev.pingdart.com",
    admin_password: "",
    admin_name: "System Administrator",
    tenant_name: "Primary Organization",
    primary_domain: "dev.pingdart.com",
    mail_hostname: "mail.dev.pingdart.com",
  });

  const loadServerState = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/setup/server", { cache: "no-store" });
      const data = await res.json();
      if (res.status === 409) {
        onCompleted();
        return;
      }
      if (!data.success) {
        setErrorMsg(data.error?.message ?? "Failed to inspect server state.");
        return;
      }
      setHelperEnabled(Boolean(data.data?.helper_enabled));
      setHelperReason(data.data?.helper_reason ?? null);
      setMailforgeHealthy(Boolean(data.data?.mailforge_healthy));
      const pf = data.data?.preflight as PreflightData | undefined;
      if (pf) {
        setPreflight(pf);
        if (pf.hostname && pf.hostname.includes(".")) {
          setMailHost(pf.hostname);
        }
        const steps = pf.setup_state?.steps ?? {};
        if (steps.config_env?.status === "completed") {
          setActiveStep(4);
        } else if (steps.firewall?.status === "completed") {
          setActiveStep(3);
        } else if (steps.mysql_databases?.status === "completed") {
          setActiveStep(2);
        }
      }
    } catch {
      setErrorMsg("Network error while inspecting server state.");
    } finally {
      setLoading(false);
    }
  }, [onCompleted]);

  useEffect(() => {
    if (!setupCompleted) {
      void loadServerState();
    } else {
      setLoading(false);
    }
  }, [setupCompleted, loadServerState]);

  async function runServerAction(
    action: string,
    args: Record<string, unknown> = {},
    confirm = false
  ): Promise<boolean> {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/setup/server", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setup_session_id: sessionId,
          action,
          args,
          confirm,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setErrorMsg(data.error?.message ?? `Action ${action} failed.`);
        return false;
      }
      await loadServerState();
      return true;
    } catch {
      setErrorMsg(`Network error executing ${action}.`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const completedSteps = preflight?.setup_state?.steps ?? {};
  const isInterrupted = Boolean(preflight?.setup_state?.interrupted);

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
      {/* Sidebar */}
      <aside className="w-full shrink-0 bg-gradient-to-b from-[#06122E] via-[#091c47] to-[#0e2a66] p-6 text-white md:h-full md:min-h-0 md:w-72 md:overflow-y-auto">
        <div className="flex items-center gap-2.5">
          <img src="/logo.png" alt="PingMail" className="h-7 w-7 object-contain" />
          <div>
            <h2 className="text-base font-bold leading-tight text-white">PingMail Setup</h2>
            <p className="text-xs text-cyan-200/75">Server &amp; MailForge Wizard</p>
          </div>
        </div>

        <ol className="mt-6 space-y-1.5">
          {WIZARD_STEPS.map((s, idx) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => setActiveStep(idx)}
                className={`flex w-full items-center gap-3 rounded-[5px] px-3 py-2.5 text-left text-xs font-medium transition ${
                  activeStep === idx
                    ? "bg-white/10 text-[#67F5FF] shadow-sm"
                    : "text-slate-200/80 hover:bg-white/5 hover:text-white"
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    activeStep === idx
                      ? "bg-[#67F5FF] text-[#06122E]"
                      : "bg-white/15 text-slate-200"
                  }`}
                >
                  {idx + 1}
                </span>
                <span className="truncate">{s.short}</span>
              </button>
            </li>
          ))}
        </ol>

        <div className="mt-6 rounded-md border border-white/10 bg-white/5 p-3 text-[11px] text-slate-200">
          <div className="font-semibold text-[#67F5FF]">Privileged Helper</div>
          <div className="mt-1">
            {helperEnabled ? (
              <span className="text-emerald-300">Connected (Unix Socket)</span>
            ) : (
              <span className="text-amber-300">Local / Mocked Mode</span>
            )}
          </div>
          {!helperEnabled && helperReason && (
            <p className="mt-1 text-[10px] text-slate-300/80">{helperReason}</p>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-h-0 flex-1 p-5 md:h-full md:overflow-y-auto md:p-8">
        <div className="mx-auto max-w-4xl overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center justify-between gap-4 border-b border-cyan-100 bg-gradient-to-r from-[#ecfeff] via-[#f0fdfa] to-[#e0f2fe] px-7 py-5 dark:border-white/10 dark:from-[#06122E] dark:via-[#091c47] dark:to-[#0e2a66]">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#06122E] dark:text-white">
                PingMail Server Setup — Phase P2
              </h1>
              <p className="mt-1 text-xs text-slate-600 dark:text-cyan-200/80">
                Two-database isolation (mailforge_db + pingmail_web), SSH-safe firewall, and atomic bootstrap.
              </p>
            </div>
            {setupCompleted ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">
                <Lock className="h-3.5 w-3.5" /> Setup Locked
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void loadServerState()}
                disabled={loading || busy}
                className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            )}
          </div>

          <div className="p-7">
            {setupCompleted ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Server Setup Complete &amp; Locked
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      First administrator and primary domain are initialized. Sign in to manage mailboxes and DNS.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onGoToAdmin}
                  className="inline-flex items-center gap-2 rounded bg-[#06122E] px-5 py-2.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e]"
                >
                  Go to Admin Sign In <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {isInterrupted && (
                  <div className="flex items-center gap-2.5 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Previous setup session was interrupted. Completed steps are preserved for safe resume.
                    </span>
                  </div>
                )}

                {errorMsg && (
                  <div className="rounded border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                    {errorMsg}
                  </div>
                )}

                {statusMsg && (
                  <div className="rounded border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    {statusMsg}
                  </div>
                )}

                {/* Active Step Header */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-white/10">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Step {activeStep + 1} of {WIZARD_STEPS.length}: {WIZARD_STEPS[activeStep].full}
                    </h2>
                  </div>
                  <span className="rounded bg-cyan-50 px-2.5 py-1 text-[11px] font-semibold text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                    Step {activeStep + 1}/{WIZARD_STEPS.length}
                  </span>
                </div>

                {/* Step 1: System Preflight */}
                {activeStep === 0 && (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded border border-slate-200 p-3 dark:border-white/10">
                        <div className="text-slate-500">OS / Arch</div>
                        <div className="mt-1 font-semibold">
                          {preflight ? `${preflight.os_platform} (${preflight.os_arch})` : "—"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 p-3 dark:border-white/10">
                        <div className="text-slate-500">CPU / RAM</div>
                        <div className="mt-1 font-semibold">
                          {preflight ? `${preflight.cpu_cores ?? "?"} vCPU · ${preflight.total_mem_mb} MB` : "—"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 p-3 dark:border-white/10">
                        <div className="text-slate-500">Free Disk / SSH</div>
                        <div className="mt-1 font-semibold">
                          {preflight
                            ? `${preflight.disk_free_gb ?? "?"} GB · SSH :${preflight.ssh_port}`
                            : "—"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 p-3 dark:border-white/10">
                        <div className="text-slate-500">MailForge Engine</div>
                        <div className="mt-1 font-semibold">
                          {mailforgeHealthy ? (
                            <span className="text-emerald-600">Healthy</span>
                          ) : (
                            <span className="text-amber-600">Not Started</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="rounded border border-slate-200 p-4 dark:border-white/10">
                      <div className="mb-2 font-semibold">Detected Mail &amp; Web Ports</div>
                      <div className="flex flex-wrap gap-2">
                        {preflight &&
                          Object.entries(preflight.ports).map(([port, info]) => (
                            <span
                              key={port}
                              className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                                info.listening
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"
                                  : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                              }`}
                            >
                              :{port} {info.listening ? "in use" : "free"}
                            </span>
                          ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Step 2: MySQL Configuration */}
                {activeStep === 1 && (
                  <div className="space-y-4 text-xs">
                    <div className="flex items-center justify-between rounded border border-slate-200 p-3 dark:border-white/10">
                      <div>
                        <span className="font-semibold">MySQL / MariaDB Detection: </span>
                        {preflight?.services.mysql ? (
                          <span className="text-emerald-600">
                            Installed ({preflight.services.mysql_running ? "running" : "stopped"})
                          </span>
                        ) : (
                          <span className="text-amber-600">Not detected</span>
                        )}
                      </div>
                      {!preflight?.services.mysql && (
                        <button
                          type="button"
                          disabled={busy || !mysqlConfirm || !helperEnabled}
                          onClick={async () => {
                            const ok = await runServerAction("install_package", { target: "mysql" }, true);
                            if (ok) setStatusMsg("MySQL installed via setup helper.");
                          }}
                          className="rounded bg-[#06122E] px-3 py-1.5 font-semibold text-[#67F5FF] disabled:opacity-40"
                        >
                          Install MySQL
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">MailForge Database</span>
                        <input
                          value={mysqlForm.mailforge_db}
                          onChange={(e) => setMysqlForm((f) => ({ ...f, mailforge_db: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Next.js Web Database</span>
                        <input
                          value={mysqlForm.web_db}
                          onChange={(e) => setMysqlForm((f) => ({ ...f, web_db: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">MailForge DB User</span>
                        <input
                          value={mysqlForm.mailforge_user}
                          onChange={(e) => setMysqlForm((f) => ({ ...f, mailforge_user: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Next.js DB User</span>
                        <input
                          value={mysqlForm.web_user}
                          onChange={(e) => setMysqlForm((f) => ({ ...f, web_user: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">
                          MailForge DB Password (min 12 chars)
                        </span>
                        <input
                          type="password"
                          value={mysqlForm.mailforge_password}
                          onChange={(e) => setMysqlForm((f) => ({ ...f, mailforge_password: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">
                          Next.js DB Password (min 12 chars)
                        </span>
                        <input
                          type="password"
                          value={mysqlForm.web_password}
                          onChange={(e) => setMysqlForm((f) => ({ ...f, web_password: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                    </div>

                    <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5">
                      <div className="font-semibold">Exact Database Operations</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">
                        Creates databases <code>{mysqlForm.mailforge_db}</code> and <code>{mysqlForm.web_db}</code>{" "}
                        (using <code>CREATE DATABASE IF NOT EXISTS</code> — existing databases are never overwritten)
                        with isolated users <code>{mysqlForm.mailforge_user}</code> and <code>{mysqlForm.web_user}</code>.
                      </p>
                      <label className="mt-2 flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={mysqlConfirm}
                          onChange={(e) => setMysqlConfirm(e.target.checked)}
                        />
                        <span>I confirm creating/configuring these separated databases without overwriting existing data.</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={busy || !mysqlConfirm || !helperEnabled}
                      onClick={async () => {
                        const ok = await runServerAction("configure_mysql", mysqlForm, true);
                        if (ok) setStatusMsg("Separate MailForge & Next.js databases configured.");
                      }}
                      className="rounded bg-[#06122E] px-4 py-2 font-semibold text-[#67F5FF] disabled:opacity-40"
                    >
                      Configure Separate Databases
                    </button>
                  </div>
                )}

                {/* Step 3: Required Services */}
                {activeStep === 2 && (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {(["redis", "clamav", "firewall", "caddy"] as const).map((svc) => {
                        const installed = preflight?.services[svc] ?? false;
                        const running = preflight?.services[`${svc}_running`] ?? false;
                        return (
                          <div
                            key={svc}
                            className="flex items-center justify-between rounded border border-slate-200 p-3 dark:border-white/10"
                          >
                            <div>
                              <div className="font-semibold uppercase">{svc}</div>
                              <div className="text-slate-500">
                                {installed ? (running ? "Installed & running" : "Installed (stopped)") : "Not installed"}
                              </div>
                            </div>
                            {!installed && (
                              <button
                                type="button"
                                disabled={busy || !servicesConfirm || !helperEnabled}
                                onClick={async () => {
                                  const ok = await runServerAction("install_package", { target: svc }, true);
                                  if (ok) setStatusMsg(`Installed ${svc}.`);
                                }}
                                className="rounded bg-[#06122E] px-3 py-1.5 font-semibold text-[#67F5FF] disabled:opacity-40"
                              >
                                Install {svc}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5">
                      <div className="font-semibold">Exact Firewall Operations</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">
                        1) Allow SSH port <strong>{preflight?.ssh_port ?? 22}/tcp</strong> FIRST to prevent lockout.
                        <br />
                        2) Allow mail &amp; web ports: 80, 443, 25, 465, 587, 143, 993, 110, 995/tcp, then enable firewall.
                      </p>
                      <label className="mt-2 flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={servicesConfirm}
                          onChange={(e) => setServicesConfirm(e.target.checked)}
                        />
                        <span>I confirm package installations and SSH-safe firewall rules.</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={busy || !servicesConfirm || !helperEnabled}
                      onClick={async () => {
                        const ok = await runServerAction("configure_firewall", {}, true);
                        if (ok) setStatusMsg("Firewall configured with SSH protected first.");
                      }}
                      className="rounded bg-[#06122E] px-4 py-2 font-semibold text-[#67F5FF] disabled:opacity-40"
                    >
                      Apply SSH-Safe Firewall Rules
                    </button>
                  </div>
                )}

                {/* Step 4: MailForge Configuration */}
                {activeStep === 3 && (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Mail Hostname (FQDN)</span>
                        <input
                          value={mailHost}
                          onChange={(e) => setMailHost(e.target.value)}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Redis URL</span>
                        <input
                          value={redisUrl}
                          onChange={(e) => setRedisUrl(e.target.value)}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                    </div>

                    <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5">
                      <div className="font-semibold">Exact Configuration Operations</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">
                        Writes <code>/etc/mailforge/mailforge.env</code> and <code>/etc/pingmail/web.env</code> (mode 0600),
                        then starts <code>mailforge-engine</code> only after MySQL and firewall checks pass.
                      </p>
                      <label className="mt-2 flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={envConfirm}
                          onChange={(e) => setEnvConfirm(e.target.checked)}
                        />
                        <span>I confirm writing environment files and starting MailForge engine.</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busy || !envConfirm || !helperEnabled}
                        onClick={async () => {
                          const ok = await runServerAction(
                            "write_env",
                            {
                              mail_host: mailHost,
                              redis_url: redisUrl,
                              ...mysqlForm,
                            },
                            true
                          );
                          if (ok) setStatusMsg("Environment files written.");
                        }}
                        className="rounded bg-[#06122E] px-4 py-2 font-semibold text-[#67F5FF] disabled:opacity-40"
                      >
                        Write Environment Files
                      </button>
                      <button
                        type="button"
                        disabled={busy || !envConfirm || !helperEnabled}
                        onClick={async () => {
                          const ok = await runServerAction(
                            "control_service",
                            { service: "mailforge-engine", action: "restart" },
                            true
                          );
                          if (ok) setStatusMsg("MailForge service restarted.");
                        }}
                        className="rounded border border-slate-300 px-4 py-2 font-semibold hover:bg-slate-50 disabled:opacity-40 dark:border-white/15"
                      >
                        Start / Restart MailForge
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          const ok = await runServerAction("mailforge_health", {}, false);
                          if (ok) setStatusMsg("Checked MailForge /health endpoint.");
                        }}
                        className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-4 py-2 font-semibold hover:bg-slate-50 dark:border-white/15"
                      >
                        <Activity className="h-3.5 w-3.5" /> Verify Rust Health
                      </button>
                    </div>

                    <div className="text-xs font-medium">
                      MailForge Health:{" "}
                      {mailforgeHealthy ? (
                        <span className="text-emerald-600">Healthy</span>
                      ) : (
                        <span className="text-amber-600">Unreachable</span>
                      )}
                      {completedSteps.config_env?.status === "completed" && (
                        <span className="ml-3 text-emerald-600">· Env Written</span>
                      )}
                    </div>
                  </div>
                )}

                {/* Step 5: Administrator Bootstrap */}
                {activeStep === 4 && (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Admin Email</span>
                        <input
                          value={bootstrapForm.admin_email}
                          onChange={(e) => setBootstrapForm((f) => ({ ...f, admin_email: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Admin Password</span>
                        <input
                          type="password"
                          value={bootstrapForm.admin_password}
                          onChange={(e) => setBootstrapForm((f) => ({ ...f, admin_password: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Tenant Name</span>
                        <input
                          value={bootstrapForm.tenant_name}
                          onChange={(e) => setBootstrapForm((f) => ({ ...f, tenant_name: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Primary Domain</span>
                        <input
                          value={bootstrapForm.primary_domain}
                          onChange={(e) => setBootstrapForm((f) => ({ ...f, primary_domain: e.target.value }))}
                          className="w-full rounded border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-[#06131c]"
                        />
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        setErrorMsg(null);
                        setStatusMsg(null);
                        try {
                          const res = await fetch("/api/v1/setup", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(bootstrapForm),
                          });
                          const data = await res.json();
                          if (data.success) {
                            window.localStorage.removeItem("pingmail_setup_session_id");
                            window.sessionStorage.removeItem("pingmail_setup_session_id");
                            setStatusMsg("Administrator bootstrapped and setup permanently locked.");
                            onCompleted();
                          } else {
                            setErrorMsg(data.error?.message ?? "Bootstrap failed.");
                          }
                        } catch {
                          setErrorMsg("Network error during bootstrap.");
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-2 rounded bg-[#06122E] px-5 py-2.5 font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-40"
                    >
                      <Rocket className="h-3.5 w-3.5" /> Initialize &amp; Lock Setup
                    </button>
                  </div>
                )}

                {/* Navigation Footer */}
                <div className="flex items-center justify-between border-t border-slate-100 pt-4 dark:border-white/10">
                  <button
                    type="button"
                    disabled={activeStep === 0}
                    onClick={() => setActiveStep((s) => Math.max(0, s - 1))}
                    className="rounded border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:text-slate-300"
                  >
                    Back
                  </button>
                  {activeStep < WIZARD_STEPS.length - 1 && (
                    <button
                      type="button"
                      onClick={() => setActiveStep((s) => Math.min(WIZARD_STEPS.length - 1, s + 1))}
                      className="inline-flex items-center gap-1.5 rounded bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e]"
                    >
                      Next: {WIZARD_STEPS[activeStep + 1].short} <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
