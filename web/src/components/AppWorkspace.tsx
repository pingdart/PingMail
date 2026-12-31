"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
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
  User,
  Settings,
  Eye,
  EyeOff,
  Wifi,
  Shield,
  Play,
  Rocket,
  HardDrive,
  Activity,
} from "lucide-react";
import { AdminSidebar, type AdminSection } from "@/components/AdminSidebar";
import { AdminsPanel } from "@/components/AdminsPanel";
import { ApiKeysPanel } from "@/components/ApiKeysPanel";
import { DomainManager } from "@/components/DomainManager";
import { LicensePanel } from "@/components/LicensePanel";
import { LogsPanel } from "@/components/LogsPanel";
import { MailboxQuotaPanel } from "@/components/MailboxQuotaPanel";
import { MailboxRoutingPanel } from "@/components/MailboxRoutingPanel";
import { MailQueuePanel } from "@/components/MailQueuePanel";
import { SecurityPanel } from "@/components/SecurityPanel";
import { ServerConfigPanel } from "@/components/ServerConfigPanel";
import { SystemOpsPanel } from "@/components/SystemOpsPanel";
import { WebmailClient } from "@/components/WebmailClient";
import { formatLocalDateTime } from "@/lib/date-utils";

type WorkspaceMode = "admin" | "webmail" | "setup";

interface HealthData {
  control_plane: string;
  mysql: string;
  sqlite?: string;
  database?: string;
  database_engine?: "mysql" | "sqlite";
  redis: string;
  mail_engine: string;
  version: string;
}

interface OverviewData {
  domains_total: number;
  domains_verified?: number;
  dkim_active_keys?: number;
  mailboxes_total: number;
  mailboxes_active: number;
  aliases_total?: number;
  forwarding_active?: number;
  storage_used_bytes?: number;
  storage_quota_bytes?: number;
  messages_total?: number;
  queue: { pending?: number; delivering?: number; dlq?: number } | null;
  queue_db?: {
    pending: number;
    delivering: number;
    delivered: number;
    failed: number;
    dlq: number;
  };
  auth_24h?: { successes: number; failures: number };
  backups?: { total: number; last_backup_at: string | null };
  license_edition?: string;
  recent_audit?: { id: string; action: string; target_type: string; created_at: string }[];
  runtime?: {
    uptime_seconds: number;
    rss_mb: number;
    system_mem_pct: number;
    system_total_mb?: number;
    load_1m: number;
    cpu_cores?: number;
    platform?: string;
  };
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

const SETUP_STEPS = [
  {
    short: "Environment & Port 25",
    full: "Environment & Outbound Port 25 Validation",
    icon: Wifi,
  },
  {
    short: "Server & Hostname",
    full: "Server & Mail Hostname Configuration",
    icon: Server,
  },
  {
    short: "Secret Generation",
    full: "Secret Generation (.env & Internal HMAC)",
    icon: Shield,
  },
  {
    short: "Database & Remote",
    full: "Database (MySQL 8 / SQLite) & Remote Services",
    icon: Database,
  },
  {
    short: "Start Services",
    full: "Start & Verify Rust + Next.js Services",
    icon: Play,
  },
  {
    short: "DNS & Admin Login",
    full: "DNS Setup & Admin Login",
    icon: Globe,
  },
] as const;

function StatusBadge({ value }: { value?: string }) {
  const isHealthy = value === "healthy";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${isHealthy
        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
        : "border-slate-200 bg-slate-100 text-slate-600 dark:border-blue-500/25 dark:bg-blue-500/10 dark:text-blue-300"
        }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${isHealthy ? "bg-emerald-500" : "bg-slate-400 dark:bg-blue-400"
          }`}
      />
      {value ?? "checking..."}
    </span>
  );
}

export interface AppWorkspaceProps {
  initialMode?: WorkspaceMode;
  initialAdminSection?: AdminSection;
  children?: ReactNode;
}

const ADMIN_ROUTES: Record<AdminSection, string> = {
  overview: "/admin",
  domains: "/admin/domains",
  mailboxes: "/admin/mailboxes",
  queue: "/admin/queue",
  server: "/admin/server",
  security: "/admin/security",
  quotas: "/admin/quotas",
  system: "/admin/system",
  logs: "/admin/logs",
  api: "/admin/api",
  admins: "/admin/admins",
  license: "/admin/license",
  workspace: "/admin/workspace",
};

const MODE_ROUTES: Record<WorkspaceMode, string> = {
  admin: "/admin",
  webmail: "/webmail",
  setup: "/setup",
};

let cachedUser: AuthUser | null = null;
let cachedHealth: HealthData | null = null;
let cachedOverview: OverviewData | null = null;
let cachedUpdates: UpdateData | null = null;
let cachedSetupCompleted: boolean | null = null;

function readSessionCache<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeSessionCache(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    if (value === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function AppWorkspace({
  initialMode = "admin",
  initialAdminSection = "overview",
  children,
}: AppWorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [mode, setMode] = useState<WorkspaceMode>(initialMode);
  const [darkMode, setDarkMode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [webmailAuthenticated, setWebmailAuthenticated] = useState(false);
  const [adminSection, setAdminSection] = useState<AdminSection>(initialAdminSection);
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const matched = (Object.entries(ADMIN_ROUTES) as [AdminSection, string][]).find(
      ([, route]) => pathname === route
    )?.[0];
    setAdminSection(matched ?? initialAdminSection);
  }, [pathname, initialAdminSection]);

  const navigateMode = useCallback(
    (nextMode: WorkspaceMode) => {
      setMode(nextMode);
      router.push(MODE_ROUTES[nextMode]);
    },
    [router]
  );

  const navigateAdminSection = useCallback(
    (section: AdminSection) => {
      setAdminSection(section);
      router.push(ADMIN_ROUTES[section]);
    },
    [router]
  );

  const [health, setHealth] = useState<HealthData | null>(cachedHealth);
  const [user, setUser] = useState<AuthUser | null>(cachedUser);
  const [authChecked, setAuthChecked] = useState<boolean>(Boolean(cachedUser));
  const [overview, setOverview] = useState<OverviewData | null>(cachedOverview);
  const [updates, setUpdates] = useState<UpdateData | null>(cachedUpdates);
  const [setupCompleted, setSetupCompleted] = useState<boolean | null>(cachedSetupCompleted);

  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [loginError, setLoginError] = useState<string | null>(null);

  const [setupForm, setSetupForm] = useState({
    mail_hostname: "mail.company.com",
    timezone: "UTC",
    admin_email: "admin@company.com",
    admin_display_name: "Administrator",
    admin_password: "",
  });
  const [setupMsg, setSetupMsg] = useState<string | null>(null);
  const [setupDnsResult, setSetupDnsResult] = useState<{
    primary_domain: string;
    mail_hostname: string;
    dkim_record: { selector: string; dns_txt_value: string } | null;
  } | null>(null);
  const [dnsCheckStatus, setDnsCheckStatus] = useState<{
    dns?: Record<string, { status: string; values?: string[] }>;
    ports?: { port: number; label: string; reachable: boolean }[];
  } | null>(null);
  const [dnsChecking, setDnsChecking] = useState(false);

  const [connForm, setConnForm] = useState({
    db_driver: "auto" as "auto" | "mysql" | "sqlite",
    mysql_host: "127.0.0.1",
    mysql_port: "3306",
    mysql_database: "pingdart_mail",
    mysql_user: "pingdart",
    mysql_password: "",
    sqlite_path: "",
    internal_api_url: "http://127.0.0.1:8080",
    redis_url: "redis://127.0.0.1:6379",
  });
  const [connTesting, setConnTesting] = useState(false);
  const [connMsg, setConnMsg] = useState<string | null>(null);

  const databaseReady =
    health?.mysql === "healthy" || health?.sqlite === "healthy" || health?.database === "healthy";
  const servicesReady = health?.control_plane === "healthy" && databaseReady;
  const step2Valid = setupForm.mail_hostname.trim().includes(".");
  const step3Valid =
    setupForm.admin_email.includes("@") &&
    setupForm.admin_display_name.trim().length > 0 &&
    setupForm.admin_password.length >= 12;

  const canAdvanceFrom = (step: number): boolean => {
    if (step === 0) return servicesReady;
    if (step === 1) return step2Valid;
    if (step === 2) return step3Valid;
    if (step === 3) return servicesReady;
    return false;
  };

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
    try {
      const fetchJson = (url: string) => fetch(url).then((r) => r.json()).catch(() => null);
      const hasCachedSession = Boolean(cachedUser || readSessionCache<AuthUser>("pingdart_auth_user"));
      const [meRes, ovResEarly, upResEarly] = await Promise.all([
        fetchJson("/api/v1/auth/me"),
        hasCachedSession ? fetchJson("/api/v1/admin/overview") : Promise.resolve(null),
        hasCachedSession ? fetchJson("/api/v1/system/updates") : Promise.resolve(null),
      ]);
      if (meRes?.success) {
        cachedUser = meRes.data.user;
        writeSessionCache("pingdart_auth_user", meRes.data.user);
        setUser(meRes.data.user);
        setAuthChecked(true);
        const [ovRes, upRes] = hasCachedSession
          ? [ovResEarly, upResEarly]
          : await Promise.all([
              fetchJson("/api/v1/admin/overview"),
              fetchJson("/api/v1/system/updates"),
            ]);
        if (ovRes?.success) {
          cachedOverview = ovRes.data;
          writeSessionCache("pingdart_overview", ovRes.data);
          setOverview(ovRes.data);
        }
        if (upRes?.success) {
          cachedUpdates = upRes.data;
          setUpdates(upRes.data);
        }
      } else {
        cachedUser = null;
        cachedOverview = null;
        cachedUpdates = null;
        writeSessionCache("pingdart_auth_user", null);
        writeSessionCache("pingdart_overview", null);
        setUser(null);
        setOverview(null);
        setUpdates(null);
        setAuthChecked(true);
      }
    } catch {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    // Hydrate from sessionStorage immediately on hard refresh to avoid blank spinner
    if (!cachedUser) {
      const storedUser = readSessionCache<AuthUser>("pingdart_auth_user");
      if (storedUser) {
        cachedUser = storedUser;
        setUser(storedUser);
        setAuthChecked(true);
      }
    }
    if (!cachedHealth) {
      const storedHealth = readSessionCache<HealthData>("pingdart_health");
      if (storedHealth) {
        cachedHealth = storedHealth;
        setHealth(storedHealth);
      }
    }
    if (!cachedOverview) {
      const storedOverview = readSessionCache<OverviewData>("pingdart_overview");
      if (storedOverview) {
        cachedOverview = storedOverview;
        setOverview(storedOverview);
      }
    }

    const refreshHealth = () => {
      fetch("/api/v1/server/health", { cache: "no-store" })
        .then((r) => r.json())
        .then((res) => {
          if (res?.success) {
            cachedHealth = res.data;
            writeSessionCache("pingdart_health", res.data);
            setHealth(res.data);
          }
        })
        .catch(() => { });
    };

    refreshHealth();
    window.addEventListener("pingmail:health-refresh", refreshHealth);

    fetch("/api/v1/setup", { cache: "no-store" })
      .then((r) => r.json())
      .then((res) => {
        if (res?.success) {
          const dbReady = Boolean(res.data.db_ready);
          const completed = Boolean(res.data.setup_completed);
          if (dbReady) {
            cachedSetupCompleted = completed;
            setSetupCompleted(completed);
            if (!completed) {
              const serverHost =
                typeof res.data.default_mail_hostname === "string"
                  ? res.data.default_mail_hostname.trim()
                  : "";
              const browserHost =
                typeof window !== "undefined" ? window.location.hostname.trim().toLowerCase() : "";
              const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(browserHost) || browserHost.includes(":");
              const resolvedHost =
                serverHost || (browserHost && browserHost.includes(".") && !isIp ? browserHost : "");
              const serverEmail =
                typeof res.data.default_admin_email === "string"
                  ? res.data.default_admin_email.trim()
                  : "";
              const resolvedTz =
                typeof res.data.default_timezone === "string" && res.data.default_timezone.trim()
                  ? res.data.default_timezone.trim()
                  : "";
              if (resolvedHost || serverEmail || resolvedTz) {
                const domainPart = resolvedHost.startsWith("mail.")
                  ? resolvedHost.slice(5)
                  : resolvedHost;
                setSetupForm((prev) => ({
                  ...prev,
                  ...(resolvedHost && prev.mail_hostname === "mail.company.com"
                    ? { mail_hostname: resolvedHost }
                    : {}),
                  ...(prev.admin_email === "admin@company.com"
                    ? {
                        admin_email:
                          serverEmail || (domainPart ? `admin@${domainPart}` : prev.admin_email),
                      }
                    : {}),
                  ...(resolvedTz && prev.timezone === "UTC" ? { timezone: resolvedTz } : {}),
                }));
              }
            }
            if (!completed && initialMode !== "setup") {
              navigateMode("setup");
            } else if (completed && initialMode === "setup") {
              navigateMode("admin");
            }
          }
        }
      })
      .catch(() => { });

    fetch("/api/v1/setup/connection")
      .then((r) => r.json())
      .then((res) => {
        if (res?.success && res.data) {
          setConnForm((prev) => ({
            ...prev,
            db_driver: res.data.db_driver ?? "auto",
            mysql_host: res.data.mysql_host ?? prev.mysql_host,
            mysql_port: String(res.data.mysql_port ?? 3306),
            mysql_database: res.data.mysql_database ?? prev.mysql_database,
            mysql_user: res.data.mysql_user ?? prev.mysql_user,
            sqlite_path: res.data.sqlite_path ?? prev.sqlite_path,
            internal_api_url: res.data.internal_api_url ?? prev.internal_api_url,
            redis_url: res.data.redis_url ?? prev.redis_url,
          }));
        }
      })
      .catch(() => { });

    loadProtectedData();
    return () => {
      window.removeEventListener("pingmail:health-refresh", refreshHealth);
    };
  }, [loadProtectedData]);

  const isSidebarWorkspace =
    (mode === "admin" && Boolean(user)) ||
    (mode === "webmail" && webmailAuthenticated) ||
    mode === "setup";

  return (
    <div
      className={`flex min-h-screen flex-col bg-[#f1f5f9] dark:bg-[#06131c] ${isSidebarWorkspace ? "md:h-screen md:overflow-hidden" : ""
        }`}
    >
      {/* Top Bar (hidden on full-screen login, loading screen, and webmail which has its own unified header) */}
      {!((mode === "admin" && !user) || mode === "webmail") && (
        <header className="sticky top-0 z-30 flex h-16 items-stretch border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-white/10 dark:bg-[#06131c]/95">
          {/* Brand Cap aligned with Sidebar */}
          <div
            className={`flex shrink-0 items-center justify-between gap-3 bg-[#06122E] px-5 text-white ${mode === "setup"
                ? "md:w-72"
                : mode === "admin" || (mode === "webmail" && webmailAuthenticated)
                  ? "md:w-64"
                  : ""
              }`}
          >
            <div className="flex shrink-0 items-center gap-2.5">
              <img
                src="/logo.png"
                alt="PingMail"
                className="h-8 w-8 shrink-0 object-contain"
              />
              <span className="whitespace-nowrap text-base font-bold tracking-tight text-white">
                PingMail
              </span>
            </div>
            <span className="max-w-[96px] shrink-0 truncate whitespace-nowrap rounded-full border border-[#67F5FF]/40 bg-[#67F5FF]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#67F5FF]">
              v{health?.version ?? "0.1.0"}
            </span>
          </div>

          {/* Right Header Workspace Bar */}
          <div className="flex flex-1 items-center justify-between gap-4 px-5 md:px-8">
            <div className="hidden items-center gap-2.5 sm:flex">
              <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
                <span
                  className={`h-2 w-2 rounded-full ${health?.database === "healthy" || health?.mysql === "healthy" || health?.sqlite === "healthy"
                    ? "bg-emerald-500"
                    : "bg-amber-500"
                    }`}
                />
                <span>
                  {mode === "admin" ? "Control Plane" : "Setup Wizard"}
                </span>
                <span className="text-slate-300 dark:text-white/20">·</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-cyan-200/80">
                  {health?.database_engine === "sqlite" ? "SQLite" : "MySQL"}
                </span>
              </span>
            </div>

            <div className="ml-auto flex items-center gap-2.5">
              {/* Segmented Workspace Switcher */}
              <nav className="flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100/90 p-1 dark:border-white/10 dark:bg-[#0b1d29]">
                {(
                  [
                    ["admin", "Admin", User],
                    ["webmail", "Webmail", Mail],
                    ...(setupCompleted === false ? ([["setup", "Setup", Settings]] as const) : []),
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    onClick={() => navigateMode(key)}
                    className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition ${mode === key
                      ? "bg-[#06122E] text-[#67F5FF] shadow-xs dark:bg-[#67F5FF] dark:text-[#06122E]"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                      }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </nav>

              <button
                type="button"
                data-icon-btn
                onClick={toggleTheme}
                title={darkMode ? "Switch to Light theme" : "Switch to Dark theme"}
                className="flex h-[42px] w-[42px] items-center justify-center border border-slate-200 bg-white text-slate-600 shadow-2xs transition hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-300 dark:hover:bg-white/5"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {user && (
                <button
                  onClick={async () => {
                    await fetch("/api/v1/auth/logout", { method: "POST" });
                    cachedUser = null;
                    cachedOverview = null;
                    cachedUpdates = null;
                    writeSessionCache("pingdart_auth_user", null);
                    writeSessionCache("pingdart_overview", null);
                    setUser(null);
                    setOverview(null);
                    setUpdates(null);
                  }}
                  className="flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Logout
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Admin Loading State (full-screen branded loader before initial auth check completes) */}
      {mode === "admin" && !user && !authChecked && (
        <div className="relative flex min-h-screen flex-1 flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] px-6 text-white">
          <div className="pointer-events-none absolute -bottom-32 -left-24 h-96 w-96 rounded-full bg-[#67F5FF]/10 blur-3xl" />
          <div className="pointer-events-none absolute -top-24 right-1/4 h-80 w-80 rounded-full bg-[#0891b2]/15 blur-3xl" />

          <div className="relative z-10 flex flex-col items-center text-center">
            <div className="relative flex h-20 w-20 items-center justify-center">
              <div className="absolute inset-0 animate-spin rounded-full border-2 border-[#67F5FF]/20 border-t-[#67F5FF]" />
              <img
                src="/logo.png"
                alt="PingMail"
                className="h-11 w-11 object-contain"
              />
            </div>

            <div className="mt-5 text-xl font-bold tracking-tight text-white">
              PingMail
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-xs text-cyan-200/80">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#67F5FF]" />
              <span>Loading Control Plane...</span>
            </div>
          </div>
        </div>
      )}

      {/* Admin Login (Full Screen Split) */}
      {mode === "admin" && !user && authChecked && (
        <div className="relative flex min-h-screen flex-1 items-center justify-center overflow-hidden bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] px-6 py-10 text-white">
          {/* Subtle Ambient Cyan Glows */}
          <div className="pointer-events-none absolute -bottom-32 -left-24 h-96 w-96 rounded-full bg-[#67F5FF]/10 blur-3xl" />
          <div className="pointer-events-none absolute -top-24 right-1/4 h-80 w-80 rounded-full bg-[#0891b2]/15 blur-3xl" />

          <div className="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-10 lg:grid-cols-12">
            {/* Left Side: Branding & 3x2 Feature Grid */}
            <div className="space-y-6 lg:col-span-7">
              <div className="flex items-center gap-3.5">
                <img
                  src="/logo.png"
                  alt="PingMail"
                  className="h-11 w-11 object-contain"
                />
                <div>
                  <div className="text-2xl font-bold tracking-tight text-white">
                    PingMail
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <span>Mail Server &amp; Control Plane</span>
                    <span className="rounded-full border border-[#67F5FF]/40 bg-[#67F5FF]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#67F5FF]">
                      v{health?.version ?? "0.1.0"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h1 className="text-3xl font-bold leading-tight tracking-tight text-white sm:text-4xl">
                  Unified Admin, Webmail &amp; Rust Mail Engine
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-slate-300">
                  A self-hosted, secure and scalable mail infrastructure for businesses, organizations and service providers.
                </p>
              </div>

              {/* 3x2 Feature Cards */}
              <div className="grid gap-3.5 sm:grid-cols-3">
                {[
                  { icon: Shield, title: "Argon2id Auth & Role-Based Access" },
                  { icon: Server, title: "Rust Mail Engine (SMTP, IMAP, POP3)" },
                  { icon: Globe, title: "DNS, DKIM & Deliverability Tools" },
                  { icon: Database, title: "MySQL / SQLite with Auto Fallback" },
                  { icon: HardDrive, title: "Backups & Restore Guard" },
                  { icon: Activity, title: "Live Health & System Monitoring" },
                ].map(({ icon: CardIcon, title }) => (
                  <div
                    key={title}
                    className="rounded-[10px] border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xs transition hover:border-[#67F5FF]/30 hover:bg-white/[0.07]"
                  >
                    <CardIcon className="h-5 w-5 text-[#67F5FF]" />
                    <div className="mt-3 text-xs font-medium leading-snug text-slate-100">
                      {title}
                    </div>
                  </div>
                ))}
              </div>

              {/* Compact Live Health Strip */}
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-300">
                {[
                  { label: "Control Plane", value: health?.control_plane },
                  {
                    label: health?.mysql === "healthy" ? "MySQL 8" : "SQLite Fallback",
                    value:
                      health?.mysql === "healthy"
                        ? health.mysql
                        : health?.sqlite ?? health?.mysql,
                  },
                  { label: "Redis", value: health?.redis },
                  { label: "Rust (:8080)", value: health?.mail_engine },
                ].map((s) => (
                  <span
                    key={s.label}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1"
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${s.value === "healthy" ? "bg-emerald-400" : "bg-slate-400"
                        }`}
                    />
                    <span className="text-slate-300">{s.label}:</span>
                    <span
                      className={`font-semibold capitalize ${s.value === "healthy" ? "text-emerald-300" : "text-slate-400"
                        }`}
                    >
                      {s.value ?? "..."}
                    </span>
                  </span>
                ))}
              </div>
            </div>

            {/* Right Side: White Floating Login Card with Subtle Cyan Glow */}
            <div className="flex justify-center lg:col-span-5 lg:justify-end">
              <div className="w-full max-w-md rounded-[16px] bg-white p-8 text-slate-900 shadow-[0_0_55px_rgba(103,245,255,0.22)]">
                <div className="flex flex-col items-center text-center">
                  <img
                    src="/icon.png"
                    alt="PingMail"
                    className="h-12 w-12 rounded-[12px] object-contain shadow-md"
                  />
                  <div className="mt-3 text-xl font-bold tracking-tight text-[#06122E]">
                    PingMail
                  </div>
                  <h2 className="mt-0.5 text-sm font-bold text-slate-800">
                    Administrator Sign In
                  </h2>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                    Access the mail control plane, manage domains, users, mailboxes and system services.
                  </p>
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
                  className="mt-6 space-y-4"
                >
                  <div>
                    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Mail className="h-3.5 w-3.5 text-slate-500" />
                      Email
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                      <input
                        type="email"
                        required
                        value={loginForm.email}
                        onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                        placeholder="admin@company.com"
                        className="w-full border border-slate-200 bg-slate-50/70 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-[#0891b2] focus:bg-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Lock className="h-3.5 w-3.5 text-slate-500" />
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                      <input
                        type={showPassword ? "text" : "password"}
                        required
                        value={loginForm.password}
                        onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                        placeholder="••••••••••••"
                        className="w-full border border-slate-200 bg-slate-50/70 pl-10 pr-10 text-sm text-slate-900 outline-none focus:border-[#0891b2] focus:bg-white"
                      />
                      <button
                        type="button"
                        data-icon-btn
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {loginError && <p className="text-xs font-medium text-rose-600">{loginError}</p>}

                  <button
                    type="submit"
                    className="flex w-full items-center justify-center gap-2 bg-gradient-to-r from-[#0891b2] via-[#0a4d7c] to-[#06122E] px-4 py-2.5 text-sm font-semibold text-white shadow-md transition hover:opacity-95"
                  >
                    Sign In <ArrowRight className="h-4 w-4" />
                  </button>

                  <div className="flex items-center justify-between pt-0.5 text-xs text-slate-600">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        defaultChecked
                        className="h-3.5 w-3.5 rounded accent-[#0891b2]"
                      />
                      <span>Remember me</span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setLoginError("Ask an administrator or reset via server CLI.")
                      }
                      className="font-medium text-[#0891b2] hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                </form>

                <div className="mt-6">
                  <div className="relative flex items-center justify-center">
                    <div className="w-full border-t border-slate-200" />
                    <span className="absolute bg-white px-3 text-[11px] font-medium text-slate-400">
                      Quick Access
                    </span>
                  </div>
                  <div className={`mt-4 grid gap-3 ${setupCompleted === false ? "grid-cols-2" : "grid-cols-1"}`}>
                    <button
                      type="button"
                      onClick={() => navigateMode("webmail")}
                      className="flex items-center justify-center gap-2 border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                    >
                      <Mail className="h-3.5 w-3.5 text-slate-500" />
                      Open Webmail
                    </button>
                    {setupCompleted === false && (
                      <button
                        type="button"
                        onClick={() => navigateMode("setup")}
                        className="flex items-center justify-center gap-2 border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-500" />
                        System Setup
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Dashboard (Authenticated Sidebar Layout) */}
      {mode === "admin" && user && (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
          <AdminSidebar
            user={user}
            activeSection={adminSection}
            onSelectSection={navigateAdminSection}
            databaseEngine={health?.database_engine}
            mailEngineStatus={health?.mail_engine}
          />

          {/* Main Admin Workspace */}
          <main className="min-h-0 flex-1 p-6 md:h-full md:overflow-y-auto md:overscroll-contain md:p-8">
            <div className="mx-auto max-w-6xl space-y-6">
              {adminSection === "overview" && (
                <>
                  <div>
                    <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
                      System Overview
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Live service health, domain &amp; mailbox metrics, and quick navigation.
                    </p>
                  </div>

                  <section>
                    <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Live Service Health
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        { label: "Control Plane", value: health?.control_plane, icon: Server },
                        {
                          label:
                            health?.mysql === "healthy"
                              ? "MySQL 8"
                              : "Database (SQLite Fallback)",
                          value:
                            health?.mysql === "healthy"
                              ? health.mysql
                              : health?.sqlite ?? health?.mysql,
                          icon: Database,
                        },
                        { label: "Redis Bus", value: health?.redis, icon: RefreshCw },
                        { label: "Rust Engine (:8080)", value: health?.mail_engine, icon: Globe },
                      ].map(({ label, value, icon: Icon }) => (
                        <div
                          key={label}
                          className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
                        >
                          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                            <Icon className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                            {label}
                          </div>
                          <div className="mt-2.5">
                            <StatusBadge value={value} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* 6-Card Platform & Infrastructure Metrics */}
                  <section>
                    <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Platform &amp; Infrastructure Metrics
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {/* 1. Domains & DKIM */}
                      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>Domains &amp; DKIM</span>
                          <Globe className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                        </div>
                        <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
                          {overview ? `${overview.domains_total} domains` : "—"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {overview
                            ? `${overview.domains_verified ?? 0} DNS verified · ${overview.dkim_active_keys ?? 0} active DKIM keys`
                            : "Loading..."}
                        </div>
                      </div>

                      {/* 2. Mailboxes & Routing */}
                      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>Mailboxes &amp; Routing</span>
                          <Mail className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                        </div>
                        <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
                          {overview
                            ? `${overview.mailboxes_active}/${overview.mailboxes_total} active`
                            : "—"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {overview
                            ? `${overview.aliases_total ?? 0} aliases · ${overview.forwarding_active ?? 0} active forwards`
                            : "Loading..."}
                        </div>
                      </div>

                      {/* 3. Storage & Messages */}
                      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>Storage &amp; Messages</span>
                          <HardDrive className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                        </div>
                        <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
                          {overview
                            ? `${((overview.storage_used_bytes ?? 0) / (1024 * 1024)).toFixed(1)} MB`
                            : "—"}
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                          <div
                            className="h-full rounded-full bg-[#0891b2]"
                            style={{
                              width: `${overview?.storage_quota_bytes
                                ? Math.min(
                                  100,
                                  Math.round(
                                    ((overview.storage_used_bytes ?? 0) /
                                      overview.storage_quota_bytes) *
                                    100
                                  )
                                )
                                : 0
                                }%`,
                            }}
                          />
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {overview
                            ? `${overview.messages_total ?? 0} messages · ${((overview.storage_quota_bytes ?? 0) / (1024 * 1024 * 1024)).toFixed(1)} GB quota`
                            : "Loading..."}
                        </div>
                      </div>

                      {/* 4. Mail Queue & Delivery */}
                      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>Mail Queue &amp; Delivery</span>
                          <RefreshCw className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                        </div>
                        <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
                          {overview?.queue
                            ? `${overview.queue.pending ?? 0} pending`
                            : overview?.queue_db
                              ? `${overview.queue_db.pending + overview.queue_db.delivering} queued`
                              : "—"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {overview?.queue_db
                            ? `Delivered ${overview.queue_db.delivered} · Failed ${overview.queue_db.failed} · DLQ ${overview.queue_db.dlq}`
                            : "Loading..."}
                        </div>
                      </div>

                      {/* 5. Security & Licensing (24h) */}
                      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>Security (24h) &amp; License</span>
                          <Shield className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                        </div>
                        <div className="mt-2 text-xl font-bold capitalize text-[#06122E] dark:text-white">
                          {overview ? `${overview.license_edition ?? "free"} edition` : "—"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {overview?.auth_24h
                            ? `${overview.auth_24h.successes} sign-ins · ${overview.auth_24h.failures} failed attempts`
                            : "Loading..."}
                        </div>
                      </div>

                      {/* 6. Server Runtime */}
                      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>Server Runtime</span>
                          <Activity className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-lg font-bold text-[#06122E] dark:text-white">
                          {overview?.runtime ? (
                            <>
                              <span>
                                Process {overview.runtime.rss_mb} MB · Load {overview.runtime.load_1m}
                                {overview.runtime.cpu_cores ? ` (${overview.runtime.cpu_cores}c)` : ""}
                              </span>
                              {(overview.runtime.load_1m > (overview.runtime.cpu_cores ?? 4) ||
                                overview.runtime.system_mem_pct >= 90) && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                  {overview.runtime.load_1m > (overview.runtime.cpu_cores ?? 4)
                                    ? "High Load"
                                    : "High Host RAM"}
                                </span>
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {overview?.runtime
                            ? `Host RAM ${overview.runtime.system_mem_pct}%${overview.runtime.platform ? ` (${overview.runtime.platform})` : ""} · Uptime ${Math.floor(overview.runtime.uptime_seconds / 60)}m`
                            : "Loading..."}
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Recent Audit Events & Backup/Schema Status */}
                  <section className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Recent Audit Events
                        </h3>
                        <span className="text-[11px] text-slate-400">Last 5</span>
                      </div>
                      {overview?.recent_audit && overview.recent_audit.length > 0 ? (
                        <ul className="divide-y divide-slate-100 text-xs dark:divide-white/5">
                          {overview.recent_audit.map((ev) => (
                            <li key={ev.id} className="flex items-center justify-between py-2">
                              <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                                {ev.action}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                {formatLocalDateTime(ev.created_at)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-slate-400">No audit events recorded yet.</p>
                      )}
                    </div>

                    <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
                      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Schema, Updates &amp; Backups
                      </h3>
                      <div className="space-y-2.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Active Migration</span>
                          <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                            {updates?.current_migration ?? "0008_licenses_and_backups"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Update State</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {updates?.active_update ? updates.active_update.state : "Idle"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Backup Jobs</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {overview?.backups?.total ?? 0} total
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Last Backup</span>
                          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {overview?.backups?.last_backup_at ?? "Never"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section>
                    <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Quick Actions
                    </h2>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {(
                        [
                          ["domains", "Manage Domains & DKIM", "Connect domains, generate DKIM keys & verify DNS", Globe],
                          ["mailboxes", "Manage Mailboxes & Aliases", "Create accounts, forwarding rules & autoresponders", Mail],
                          ["quotas", "Storage & Quota Accounting", "Monitor mailbox storage and usage limits", HardDrive],
                          ["license", "Ed25519 Licensing", "Activate or verify offline edition entitlements", Shield],
                          ["system", "Backups & Updates", "Run coordinated backups, restores & system updates", Settings],
                        ] as const
                      ).map(([target, title, desc, QIcon]) => (
                        <button
                          key={target}
                          type="button"
                          data-card-btn
                          onClick={() => navigateAdminSection(target)}
                          className="flex items-start gap-3 rounded-[8px] border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-[#0891b2] dark:border-white/10 dark:bg-[#0b1d29]"
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-cyan-50 text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                            <QIcon className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              {title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {desc}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              )}

              {adminSection !== "overview" && children ? (
                children
              ) : (
                <>
                  {adminSection === "domains" && <DomainManager />}
                  {adminSection === "mailboxes" && <MailboxRoutingPanel />}
                  {adminSection === "queue" && <MailQueuePanel />}
                  {adminSection === "server" && <ServerConfigPanel />}
                  {adminSection === "security" && <SecurityPanel />}
                  {adminSection === "quotas" && <MailboxQuotaPanel />}
                  {adminSection === "system" && <SystemOpsPanel />}
                  {adminSection === "logs" && <LogsPanel />}
                  {adminSection === "api" && <ApiKeysPanel />}
                  {adminSection === "admins" && <AdminsPanel />}
                  {adminSection === "license" && <LicensePanel />}
                </>
              )}
            </div>
          </main>
        </div>
      )}

      {/* Webmail View */}
      {mode === "webmail" && (
        <WebmailClient
          onAuthChange={setWebmailAuthenticated}
          onNavigateMode={navigateMode}
          version={health?.version ?? "0.1.0"}
          setupCompleted={setupCompleted !== false}
          darkMode={darkMode}
          onToggleTheme={toggleTheme}
        />
      )}

      {/* Setup Wizard View */}
      {mode === "setup" && (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
          {/* Deep Midnight Navy Left Sidebar matching Logo */}
          <aside className="w-full shrink-0 bg-gradient-to-b from-[#06122E] via-[#091c47] to-[#0e2a66] p-6 text-white md:h-full md:min-h-0 md:w-72 md:overflow-y-auto md:overscroll-contain">
            <div className="flex items-center gap-2.5">
              <img src="/logo.png" alt="PingMail" className="h-7 w-7 object-contain" />
              <div>
                <h2 className="text-base font-bold leading-tight text-white">PingMail Setup</h2>
                <p className="text-xs text-cyan-200/75">Initial server configuration</p>
              </div>
            </div>

            <ol className="mt-6 space-y-1.5">
              {SETUP_STEPS.map((s, idx) => {
                const canJump =
                  idx <= activeStep || (idx === activeStep + 1 && canAdvanceFrom(activeStep));
                return (
                  <li key={s.short}>
                    <button
                      type="button"
                      disabled={!canJump}
                      onClick={() => setActiveStep(idx)}
                      className={`flex w-full items-center gap-3 rounded-[5px] px-3 py-2.5 text-left text-xs font-medium transition disabled:opacity-45 ${activeStep === idx
                        ? "bg-white/10 text-[#67F5FF] shadow-sm"
                        : "text-slate-200/80 hover:bg-white/5 hover:text-white"
                        }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${activeStep === idx
                          ? "bg-[#67F5FF] text-[#06122E]"
                          : "bg-white/15 text-slate-200"
                          }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="truncate">{s.short}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </aside>

          {/* Main Setup Card */}
          <main className="min-h-0 flex-1 p-5 md:h-full md:overflow-y-auto md:overscroll-contain md:p-8">
            <div className="mx-auto max-w-4xl overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-[#0b1d29]">
              {/* Soft Aqua-Navy Header Banner */}
              <div className="flex items-center justify-between gap-4 border-b border-cyan-100 bg-gradient-to-r from-[#ecfeff] via-[#f0fdfa] to-[#e0f2fe] px-7 py-6 dark:border-white/10 dark:from-[#06122E] dark:via-[#091c47] dark:to-[#0e2a66]">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-[#06122E] dark:text-white">
                    Setup Wizard — P0 Bootstrap
                  </h1>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-cyan-200/80">
                    {health?.database_engine === "sqlite"
                      ? "SQLite fallback active (local mode), Argon2id admin creation, and irreversible setup lock."
                      : "Forward-only MySQL 8 migrations, Argon2id admin creation, and irreversible setup lock."}
                  </p>
                </div>
                <div className="hidden items-center gap-2 sm:flex">
                  {setupCompleted ? (
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">
                      Setup Locked
                    </span>
                  ) : (
                    <img
                      src="/icon.png"
                      alt="PingMail"
                      className="h-14 w-14 rounded-[10px] object-contain shadow-md"
                    />
                  )}
                </div>
              </div>

              <div className="p-7">
                {setupCompleted ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <CheckCircle2 className="h-6 w-6 text-emerald-500" />
                      <div>
                        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                          Step 6: DNS Setup & Admin Login
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Setup is complete and permanently locked. Sign in to connect your domain and verify DNS.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateMode("admin")}
                      className="inline-flex items-center gap-2 bg-[#06122E] px-5 py-2.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      Go to Admin Sign In <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Active Step Header */}
                    <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-white/10">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-cyan-50 text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                          {(() => {
                            const StepIcon = SETUP_STEPS[activeStep].icon;
                            return <StepIcon className="h-4.5 w-4.5" />;
                          })()}
                        </div>
                        <div>
                          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                            Step {activeStep + 1} of {SETUP_STEPS.length}: {SETUP_STEPS[activeStep].full}
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Use the sidebar or buttons below to navigate through each step.
                          </p>
                        </div>
                      </div>
                      <span className="rounded-md bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        Step {activeStep + 1}/6
                      </span>
                    </div>

                    {/* Step 1: Environment & Port 25 */}
                    {activeStep === 0 && (
                      <div className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          {[
                            { label: "Control Plane", value: health?.control_plane },
                            {
                              label:
                                health?.mysql === "healthy"
                                  ? "MySQL 8"
                                  : "Database (SQLite Fallback)",
                              value:
                                health?.mysql === "healthy"
                                  ? health.mysql
                                  : health?.sqlite ?? health?.mysql,
                            },
                            { label: "Redis Bus", value: health?.redis },
                            { label: "Rust Engine (:8080)", value: health?.mail_engine },
                          ].map((item) => (
                            <div
                              key={item.label}
                              className="flex items-center justify-between rounded-[8px] border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs dark:border-white/10 dark:bg-[#06131c]/60"
                            >
                              <span className="font-medium text-slate-700 dark:text-slate-200">
                                {item.label}
                              </span>
                              <StatusBadge value={item.value} />
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Outbound TCP port 25 is tested during VPS preflight (`scripts/ph2/ph2-preflight.sh`). You can also configure remote MySQL, SQLite, Redis, or Rust Engine (:8080) in Step 4.
                          </p>
                          <button
                            type="button"
                            onClick={() => setActiveStep(3)}
                            className="shrink-0 border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#06122E] hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-[#67F5FF]"
                          >
                            Configure DB / Remote Engine
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Step 2: Server & Mail Hostname */}
                    {activeStep === 1 && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Mail Hostname (FQDN)
                          </label>
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-50 text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                              <Server className="h-4 w-4" />
                            </span>
                            <input
                              type="text"
                              required
                              value={setupForm.mail_hostname}
                              onChange={(e) =>
                                setSetupForm({ ...setupForm, mail_hostname: e.target.value })
                              }
                              placeholder="mail.company.com"
                              className="w-full border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Time Zone
                          </label>
                          <input
                            type="text"
                            value={setupForm.timezone}
                            onChange={(e) =>
                              setSetupForm({ ...setupForm, timezone: e.target.value })
                            }
                            placeholder="UTC"
                            className="w-full border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                          />
                        </div>
                      </div>
                    )}

                    {/* Step 3: Secret Generation & Administrator Setup */}
                    {activeStep === 2 && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Administrator Email
                          </label>
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-50 text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                              <Mail className="h-4 w-4" />
                            </span>
                            <input
                              type="email"
                              required
                              value={setupForm.admin_email}
                              onChange={(e) =>
                                setSetupForm({ ...setupForm, admin_email: e.target.value })
                              }
                              placeholder="admin@company.com"
                              className="w-full border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Display Name
                          </label>
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-50 text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                              <User className="h-4 w-4" />
                            </span>
                            <input
                              type="text"
                              required
                              value={setupForm.admin_display_name}
                              onChange={(e) =>
                                setSetupForm({ ...setupForm, admin_display_name: e.target.value })
                              }
                              placeholder="Administrator"
                              className="w-full border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                          </div>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Admin Password (minimum 12 characters, hashed with Argon2id)
                          </label>
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-50 text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                              <Lock className="h-4 w-4" />
                            </span>
                            <div className="relative w-full">
                              <input
                                type={showPassword ? "text" : "password"}
                                required
                                minLength={12}
                                value={setupForm.admin_password}
                                onChange={(e) =>
                                  setSetupForm({ ...setupForm, admin_password: e.target.value })
                                }
                                placeholder="••••••••••••"
                                className="w-full border border-slate-200 bg-white pl-3.5 pr-10 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                              />
                              <button
                                type="button"
                                data-icon-btn
                                onClick={() => setShowPassword((v) => !v)}
                                className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                              >
                                {showPassword ? (
                                  <EyeOff className="h-4 w-4" />
                                ) : (
                                  <Eye className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Step 4: Database (MySQL 8 / SQLite) & Remote Services */}
                    {activeStep === 3 && (
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Database Engine (Local or Remote)
                          </label>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {(
                              [
                                ["auto", "Auto (MySQL → SQLite)"],
                                ["sqlite", "SQLite (Local)"],
                                ["mysql", "MySQL 8 (Local / Remote)"],
                              ] as const
                            ).map(([driver, label]) => (
                              <button
                                key={driver}
                                type="button"
                                onClick={() => setConnForm({ ...connForm, db_driver: driver })}
                                className={`border px-3 py-2 text-xs font-semibold transition ${connForm.db_driver === driver
                                  ? "border-[#06122E] bg-[#06122E] text-[#67F5FF] dark:border-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                                  }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {connForm.db_driver !== "sqlite" && (
                          <div className="grid gap-3 rounded-[8px] border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2 dark:border-white/10 dark:bg-[#06131c]/60">
                            <div>
                              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                MySQL Host (Local or Remote IP/Domain)
                              </label>
                              <input
                                type="text"
                                value={connForm.mysql_host}
                                onChange={(e) =>
                                  setConnForm({ ...connForm, mysql_host: e.target.value })
                                }
                                placeholder="127.0.0.1 or db.example.com"
                                className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                MySQL Port
                              </label>
                              <input
                                type="text"
                                value={connForm.mysql_port}
                                onChange={(e) =>
                                  setConnForm({ ...connForm, mysql_port: e.target.value })
                                }
                                placeholder="3306"
                                className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                Database Name
                              </label>
                              <input
                                type="text"
                                value={connForm.mysql_database}
                                onChange={(e) =>
                                  setConnForm({ ...connForm, mysql_database: e.target.value })
                                }
                                placeholder="pingdart_mail"
                                className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                MySQL Username
                              </label>
                              <input
                                type="text"
                                value={connForm.mysql_user}
                                onChange={(e) =>
                                  setConnForm({ ...connForm, mysql_user: e.target.value })
                                }
                                placeholder="pingdart"
                                className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                MySQL Password
                              </label>
                              <input
                                type="password"
                                value={connForm.mysql_password}
                                onChange={(e) =>
                                  setConnForm({ ...connForm, mysql_password: e.target.value })
                                }
                                placeholder="Leave blank to keep existing password"
                                className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                              />
                            </div>
                          </div>
                        )}

                        {connForm.db_driver !== "mysql" && (
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              SQLite File Path
                            </label>
                            <input
                              type="text"
                              value={connForm.sqlite_path}
                              onChange={(e) =>
                                setConnForm({ ...connForm, sqlite_path: e.target.value })
                              }
                              placeholder="data/pingmail.sqlite"
                              className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                          </div>
                        )}

                        <div className="grid gap-3 rounded-[8px] border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2 dark:border-white/10 dark:bg-[#06131c]/60">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Rust Engine URL (:8080 Local or Remote)
                            </label>
                            <input
                              type="url"
                              value={connForm.internal_api_url}
                              onChange={(e) =>
                                setConnForm({ ...connForm, internal_api_url: e.target.value })
                              }
                              placeholder="http://127.0.0.1:8080"
                              className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Redis URL (Local or Remote)
                            </label>
                            <input
                              type="text"
                              value={connForm.redis_url}
                              onChange={(e) =>
                                setConnForm({ ...connForm, redis_url: e.target.value })
                              }
                              placeholder="redis://127.0.0.1:6379"
                              className="w-full border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#06122E] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <button
                            type="button"
                            disabled={connTesting}
                            onClick={async () => {
                              setConnTesting(true);
                              setConnMsg(null);
                              try {
                                const res = await fetch("/api/v1/setup/connection", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    ...connForm,
                                    mysql_port: Number(connForm.mysql_port) || 3306,
                                  }),
                                }).then((r) => r.json());
                                if (res.success) {
                                  const h = res.data.health;
                                  setHealth((prev) =>
                                    prev
                                      ? { ...prev, ...h }
                                      : {
                                        control_plane: "healthy",
                                        version: "0.1.0",
                                        ...h,
                                      }
                                  );
                                  setConnMsg(
                                    `Saved! Database: ${h.database} (${h.database_engine}) · Rust Engine: ${h.mail_engine} · Redis: ${h.redis}`
                                  );
                                } else {
                                  setConnMsg(res.error?.message ?? "Failed to save connections.");
                                }
                              } catch {
                                setConnMsg("Failed to test connections.");
                              } finally {
                                setConnTesting(false);
                              }
                            }}
                            className="inline-flex items-center gap-2 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-45 dark:bg-[#67F5FF] dark:text-[#06122E]"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${connTesting ? "animate-spin" : ""}`} />
                            {connTesting ? "Testing..." : "Test & Save Connections"}
                          </button>
                          {connMsg && (
                            <span className="text-xs font-medium text-[#06122E] dark:text-[#67F5FF]">
                              {connMsg}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Step 5: Review & Initialize */}
                    {activeStep === 4 && (
                      <div className="space-y-3 rounded-[8px] border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-white/10 dark:bg-[#06131c]/60">
                        <div className="font-semibold text-slate-800 dark:text-white">
                          Ready to Initialize & Lock Setup
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div>Mail Hostname: <strong>{setupForm.mail_hostname}</strong></div>
                          <div>Time Zone: <strong>{setupForm.timezone}</strong></div>
                          <div>Admin Email: <strong>{setupForm.admin_email}</strong></div>
                          <div>Password Set: <strong>{setupForm.admin_password.length >= 12 ? "Yes (12+ chars)" : "Missing / < 12 chars"}</strong></div>
                        </div>
                      </div>
                    )}

                    {/* Step 6: DNS Setup & Admin Login */}
                    {activeStep === 5 && (
                      <div className="space-y-4 rounded-[8px] border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-white/10 dark:bg-[#06131c]/60">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900 dark:text-white">
                              DNS &amp; Port Checklist ({setupDnsResult?.primary_domain ?? setupForm.mail_hostname.replace(/^mail\./, "")})
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Add these DNS records at your domain registrar and set PTR (Reverse DNS) at your VPS provider.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={dnsChecking}
                            onClick={async () => {
                              setDnsChecking(true);
                              try {
                                const dom = setupDnsResult?.primary_domain ?? setupForm.mail_hostname.replace(/^mail\./, "");
                                const sel = setupDnsResult?.dkim_record?.selector ?? "";
                                const res = await fetch(
                                  `/api/v1/setup/dns-check?hostname=${encodeURIComponent(setupForm.mail_hostname)}&domain=${encodeURIComponent(dom)}&selector=${encodeURIComponent(sel)}`
                                ).then((r) => r.json());
                                if (res?.success) setDnsCheckStatus(res.data);
                              } finally {
                                setDnsChecking(false);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 bg-[#06122E] px-3.5 py-1.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${dnsChecking ? "animate-spin" : ""}`} />
                            {dnsChecking ? "Checking..." : "Verify DNS & Ports"}
                          </button>
                        </div>

                        {(() => {
                          const host = setupDnsResult?.mail_hostname ?? setupForm.mail_hostname;
                          const dom = setupDnsResult?.primary_domain ?? host.replace(/^mail\./, "");
                          const dkimSel = setupDnsResult?.dkim_record?.selector ?? "<selector>";
                          const dkimVal = setupDnsResult?.dkim_record?.dns_txt_value ?? "Generate in Admin → Domains → DKIM";
                          const records = [
                            { key: "a", type: "A", name: host, value: "<YOUR_VPS_PUBLIC_IP>" },
                            { key: "mx", type: "MX", name: dom, value: `10 ${host}` },
                            { key: "spf", type: "TXT", name: dom, value: `v=spf1 mx a:${host} -all` },
                            { key: "dkim", type: "TXT", name: `${dkimSel}._domainkey.${dom}`, value: dkimVal },
                            { key: "dmarc", type: "TXT", name: `_dmarc.${dom}`, value: `v=DMARC1; p=quarantine; rua=mailto:postmaster@${dom}` },
                            { key: "ptr", type: "PTR", name: "<YOUR_VPS_PUBLIC_IP>", value: `${host} (set at VPS provider)` },
                          ];
                          return (
                            <div className="space-y-2">
                              {records.map((rec) => {
                                const st = dnsCheckStatus?.dns?.[rec.key]?.status ?? "pending";
                                return (
                                  <div
                                    key={rec.key}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-slate-200 bg-white p-2.5 dark:border-white/10 dark:bg-[#0b1d29]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200">
                                          {rec.type}
                                        </span>
                                        <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                                          {rec.name}
                                        </span>
                                        <span
                                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                            st === "verified"
                                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                                              : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                                          }`}
                                        >
                                          {st}
                                        </span>
                                      </div>
                                      <div className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                        {rec.value}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => navigator.clipboard?.writeText(rec.value)}
                                      className="border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                                    >
                                      Copy
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}

                        {dnsCheckStatus?.ports && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {dnsCheckStatus.ports.map((p) => (
                              <span
                                key={p.port}
                                className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                                  p.reachable
                                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                                    : "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-400"
                                }`}
                              >
                                {p.label}: {p.reachable ? "Reachable" : "Not reachable"}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {setupMsg && (
                      <p className="text-xs font-medium text-[#06122E] dark:text-[#67F5FF]">
                        {setupMsg}
                      </p>
                    )}

                    {activeStep === 0 && !servicesReady && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                        Control Plane and Database (MySQL 8 or SQLite fallback) must be healthy before continuing to the next step.
                      </p>
                    )}

                    {/* Navigation Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <button
                        type="button"
                        disabled={activeStep === 0}
                        onClick={() => setActiveStep((s) => Math.max(0, s - 1))}
                        className="border border-slate-200 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                      >
                        Back
                      </button>

                      {activeStep < 4 ? (
                        <button
                          type="button"
                          disabled={!canAdvanceFrom(activeStep)}
                          onClick={() => setActiveStep((s) => Math.min(5, s + 1))}
                          className="inline-flex items-center gap-2 bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-40 dark:bg-[#67F5FF] dark:text-[#06122E]"
                        >
                          Next: {SETUP_STEPS[activeStep + 1].short}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      ) : activeStep === 4 ? (
                        <button
                          type="button"
                          onClick={async () => {
                            setSetupMsg(null);
                            const res = await fetch("/api/v1/setup", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify(setupForm),
                            });
                            const data = await res.json();
                            if (data.success) {
                              setSetupCompleted(true);
                              setSetupDnsResult({
                                primary_domain: data.data?.primary_domain ?? setupForm.mail_hostname.replace(/^mail\./, ""),
                                mail_hostname: data.data?.mail_hostname ?? setupForm.mail_hostname,
                                dkim_record: data.data?.dkim_record ?? null,
                              });
                              setActiveStep(5);
                              setSetupMsg("Installation completed and locked.");
                            } else {
                              setSetupMsg(data.error?.message ?? "Setup failed.");
                            }
                          }}
                          className="inline-flex items-center gap-2 bg-[#06122E] px-5 py-2.5 text-xs font-semibold text-[#67F5FF] shadow-md transition hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                        >
                          <Rocket className="h-3.5 w-3.5" />
                          Initialize & Lock Setup
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setMode("admin")}
                          className="inline-flex items-center gap-2 bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                        >
                          Go to Admin <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </main>
        </div>
      )}
    </div>
  );
}
