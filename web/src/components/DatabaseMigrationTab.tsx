"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";

interface TableRowSummary {
  name: string;
  rows: number;
}

interface SqliteBackupEntry {
  name: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
}

interface DatabaseStatusInfo {
  driver: "sqlite" | "mysql";
  status: "healthy" | "unreachable";
  nameOrPath: string;
  sizeBytes: number | null;
  tableCount: number;
  totalRows: number;
  tables: TableRowSummary[];
  mysqlDetails?: {
    version: string | null;
    charset: string | null;
    collation: string | null;
    ssl: boolean;
  };
  sqliteRollback?: {
    available: boolean;
    path: string;
    sizeBytes: number | null;
    backups: SqliteBackupEntry[];
  };
  mysqlConfig: {
    host: string;
    port: number;
    database: string;
    user: string;
    ssl: boolean;
    has_password: boolean;
  };
}

interface MysqlTestResult {
  ok: boolean;
  reachable: boolean;
  mysqlVersion: string | null;
  databaseExists: boolean;
  databaseCreated: boolean;
  privileges: {
    required: string[];
    granted: string[];
    missing: string[];
    allGranted: boolean;
  };
  conflictingTables: TableRowSummary[];
  hasConflicts: boolean;
  errorCode?: string;
  errorMessage?: string;
  testToken?: string;
}

interface MigrationStepState {
  key: string;
  label: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  detail?: string;
}

interface TableCopyProgress {
  table: string;
  copied: number;
  total: number;
  status: "pending" | "copying" | "done" | "failed";
}

interface TableVerificationResult {
  table: string;
  sqliteRows: number;
  mysqlRows: number;
  checksumMatch: boolean;
}

interface MigrationJobState {
  jobId: string;
  status: "running" | "completed" | "failed";
  percent: number;
  currentStep: string;
  currentTable: string | null;
  steps: MigrationStepState[];
  tables: TableCopyProgress[];
  logs: string[];
  backupPath: string | null;
  verification: TableVerificationResult[];
  partialMysqlTables: string[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || Number.isNaN(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DatabaseMigrationTab() {
  const [dbStatus, setDbStatus] = useState<DatabaseStatusInfo | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("3306");
  const [database, setDatabase] = useState("pingdart_mail");
  const [user, setUser] = useState("pingdart");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [ssl, setSsl] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<MysqlTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const [migrating, setMigrating] = useState(false);
  const [job, setJob] = useState<MigrationJobState | null>(null);
  const [migrateError, setMigrateError] = useState<string | null>(null);

  const [showTables, setShowTables] = useState(false);
  const [showRollbackModal, setShowRollbackModal] = useState(false);
  const [rollbackMode, setRollbackMode] = useState<"keep_sqlite" | "restore_backup" | "sync_from_mysql">("sync_from_mysql");
  const [selectedBackupPath, setSelectedBackupPath] = useState("");
  const [rollingBack, setRollingBack] = useState(false);
  const [rollbackMsg, setRollbackMsg] = useState<string | null>(null);
  const [rollbackError, setRollbackError] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const initializedFormRef = useRef(false);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch("/api/v1/system/database/status", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && data.data?.database) {
        const db: DatabaseStatusInfo = data.data.database;
        setDbStatus(db);
        if (!initializedFormRef.current && db.mysqlConfig) {
          initializedFormRef.current = true;
          setHost(db.mysqlConfig.host || "127.0.0.1");
          setPort(String(db.mysqlConfig.port || 3306));
          setDatabase(db.mysqlConfig.database || "pingdart_mail");
          setUser(db.mysqlConfig.user || "pingdart");
          setSsl(Boolean(db.mysqlConfig.ssl));
        }
        if (data.data.active_migration) {
          setJob(data.data.active_migration);
          setMigrating(data.data.active_migration.status === "running");
        }
      }
    } catch {
      // Ignore transient load error
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    return () => stopPolling();
  }, [loadStatus, stopPolling]);

  const invalidateTest = () => {
    if (testResult || testError) {
      setTestResult(null);
      setTestError(null);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await fetch("/api/v1/system/database/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: host.trim(),
          port: Number(port) || 3306,
          database: database.trim(),
          user: user.trim(),
          password,
          ssl,
        }),
      });
      const data = await res.json();
      if (!data?.success) {
        setTestError(data?.error?.message ?? "Connection test failed.");
        return;
      }
      setTestResult(data.data.test as MysqlTestResult);
    } catch {
      setTestError("Network error while testing MySQL connection.");
    } finally {
      setTesting(false);
    }
  };

  const pollJob = useCallback(
    (jobId: string) => {
      stopPolling();
      pollTimerRef.current = setInterval(async () => {
        try {
          const res = await fetch(
            `/api/v1/system/database/migrate?jobId=${encodeURIComponent(jobId)}`,
            { cache: "no-store" }
          );
          const data = await res.json();
          if (data?.success && data.data?.job) {
            const nextJob: MigrationJobState = data.data.job;
            setJob(nextJob);
            if (nextJob.status !== "running") {
              stopPolling();
              setMigrating(false);
              await loadStatus();
              if (nextJob.status === "completed") {
                window.dispatchEvent(new Event("pingmail:health-refresh"));
              }
            }
          }
        } catch {
          // Keep polling on transient error
        }
      }, 500);
    },
    [loadStatus, stopPolling]
  );

  const handleStartMigration = async () => {
    if (!testResult?.ok || !testResult.testToken) return;
    if (testResult.hasConflicts && !confirmOverwrite) return;

    setShowConfirmModal(false);
    setMigrating(true);
    setMigrateError(null);
    setJob(null);

    try {
      const res = await fetch("/api/v1/system/database/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: host.trim(),
          port: Number(port) || 3306,
          database: database.trim(),
          user: user.trim(),
          password,
          ssl,
          test_token: testResult.testToken,
          allow_overwrite: confirmOverwrite,
        }),
      });
      const data = await res.json();
      if (!data?.success) {
        setMigrateError(data?.error?.message ?? "Failed to start migration.");
        setMigrating(false);
        return;
      }
      const startedJob: MigrationJobState = data.data.job;
      setJob(startedJob);
      pollJob(startedJob.jobId);
    } catch {
      setMigrateError("Network error while starting migration.");
      setMigrating(false);
    }
  };

  const handleRollbackToSqlite = async () => {
    setRollingBack(true);
    setRollbackError(null);
    setRollbackMsg(null);
    try {
      const res = await fetch("/api/v1/system/database/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: rollbackMode,
          ...(rollbackMode === "restore_backup" ? { backup_path: selectedBackupPath } : {}),
        }),
      });
      const data = await res.json();
      if (!data?.success) {
        setRollbackError(data?.error?.message ?? "Rollback to SQLite failed.");
        return;
      }
      setShowRollbackModal(false);
      setJob(null);
      setTestResult(null);
      const r = data.data.rollback;
      setRollbackMsg(
        r.mode === "sync_from_mysql"
          ? `Rolled back to SQLite and synced ${r.rowsSynced ?? 0} rows from MySQL.`
          : `Rolled back to SQLite (${r.sqlitePath}).`
      );
      await loadStatus();
      window.dispatchEvent(new Event("pingmail:health-refresh"));
    } catch {
      setRollbackError("Network error while rolling back to SQLite.");
    } finally {
      setRollingBack(false);
    }
  };

  const canMigrate =
    dbStatus?.driver === "sqlite" &&
    Boolean(testResult?.ok && testResult?.testToken) &&
    !testing &&
    !migrating;

  return (
    <div className="space-y-5">
      {/* Current Database Status Card */}
      <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF]/15">
              <Database className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#06122E] dark:text-white">
                Current Active Database
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Live control-plane storage engine and schema metrics
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadStatus}
            disabled={loadingStatus}
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {dbStatus ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-[8px] border border-slate-100 bg-slate-50 p-3 dark:border-white/5 dark:bg-[#06131c]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Engine Type
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-bold text-[#06122E] dark:text-white">
                <span>{dbStatus.driver === "mysql" ? "MySQL" : "SQLite"}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    dbStatus.status === "healthy"
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                      : "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                  }`}
                >
                  {dbStatus.status}
                </span>
              </div>
            </div>

            <div className="rounded-[8px] border border-slate-100 bg-slate-50 p-3 sm:col-span-2 dark:border-white/5 dark:bg-[#06131c]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {dbStatus.driver === "mysql" ? "Target Endpoint" : "Database File"}
              </div>
              <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-700 dark:text-cyan-200">
                {dbStatus.nameOrPath}
              </div>
            </div>

            <div className="rounded-[8px] border border-slate-100 bg-slate-50 p-3 dark:border-white/5 dark:bg-[#06131c]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Size
              </div>
              <div className="mt-1 text-sm font-bold text-[#06122E] dark:text-white">
                {formatBytes(dbStatus.sizeBytes)}
              </div>
            </div>

            <div className="rounded-[8px] border border-slate-100 bg-slate-50 p-3 dark:border-white/5 dark:bg-[#06131c]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Tables / Rows
              </div>
              <div className="mt-1 text-sm font-bold text-[#06122E] dark:text-white">
                {dbStatus.tableCount} tables · {dbStatus.totalRows.toLocaleString()} rows
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 text-xs text-slate-500">Loading database metrics...</div>
        )}
      </div>

      {/* Rollback Success Banner */}
      {rollbackMsg && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{rollbackMsg}</span>
          </div>
        </div>
      )}

      {/* Already on MySQL Details & Rollback Card */}
      {dbStatus?.driver === "mysql" && (
        <div className="space-y-4">
          <div className="rounded-[8px] border border-emerald-200 bg-emerald-50/70 p-5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>PingMail is actively running on MySQL</span>
              </div>
              <button
                type="button"
                onClick={() => setShowTables((prev) => !prev)}
                className="rounded-[8px] border border-emerald-300 bg-white px-3 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-500/30 dark:bg-[#06131c] dark:text-emerald-200"
              >
                {showTables ? "Hide Table Breakdown" : `View All ${dbStatus.tableCount} Tables`}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] opacity-90">
              All control-plane, webmail, workspace, and audit queries are routed to{" "}
              <span className="font-mono font-semibold">{dbStatus.nameOrPath}</span>. Configuration
              is persisted in server runtime config so restarts remain on MySQL.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-[8px] border border-emerald-200/70 bg-white/80 p-3 dark:border-white/10 dark:bg-[#06131c]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  MySQL Version
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-[#06122E] dark:text-white">
                  {dbStatus.mysqlDetails?.version ?? "MySQL 8"}
                </div>
              </div>
              <div className="rounded-[8px] border border-emerald-200/70 bg-white/80 p-3 dark:border-white/10 dark:bg-[#06131c]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Charset / Collation
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-[#06122E] dark:text-white">
                  {dbStatus.mysqlDetails?.charset ?? "utf8mb4"} /{" "}
                  {dbStatus.mysqlDetails?.collation ?? "utf8mb4_unicode_ci"}
                </div>
              </div>
              <div className="rounded-[8px] border border-emerald-200/70 bg-white/80 p-3 dark:border-white/10 dark:bg-[#06131c]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Connection User &amp; TLS
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-[#06122E] dark:text-white">
                  {dbStatus.mysqlConfig.user} ·{" "}
                  {dbStatus.mysqlDetails?.ssl ? "TLS Enabled" : "Standard TCP"}
                </div>
              </div>
              <div className="rounded-[8px] border border-emerald-200/70 bg-white/80 p-3 dark:border-white/10 dark:bg-[#06131c]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  SQLite Rollback File
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-[#06122E] dark:text-white">
                  {dbStatus.sqliteRollback?.available
                    ? `Preserved (${formatBytes(dbStatus.sqliteRollback.sizeBytes)})`
                    : "Not found"}
                </div>
              </div>
            </div>

            {showTables && dbStatus.tables.length > 0 && (
              <div className="mt-4 max-h-60 overflow-y-auto rounded-[8px] border border-emerald-200/70 bg-white dark:border-white/10 dark:bg-[#06131c]">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-[#0b1d29]">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Table Name</th>
                      <th className="px-3 py-2 font-semibold text-right">Rows</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {dbStatus.tables.map((t) => (
                      <tr key={t.name}>
                        <td className="px-3 py-1.5 font-mono text-slate-700 dark:text-slate-200">
                          {t.name}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-slate-600 dark:text-slate-300">
                          {t.rows.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Rollback to SQLite Card */}
          <div className="rounded-[8px] border border-amber-200 bg-white p-5 text-xs shadow-xs dark:border-amber-500/30 dark:bg-[#0b1d29]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#06122E] dark:text-white">
                  Rollback to SQLite
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Switch PingMail back to SQLite ({dbStatus.sqliteRollback?.path}). You can sync
                  current MySQL data back to SQLite or restore a pre-migration snapshot.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRollbackError(null);
                  setRollbackMode("sync_from_mysql");
                  if (dbStatus.sqliteRollback?.backups?.[0]?.path) {
                    setSelectedBackupPath(dbStatus.sqliteRollback.backups[0].path);
                  }
                  setShowRollbackModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Rollback to SQLite
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MySQL Migration Form */}
      {dbStatus?.driver === "sqlite" && (
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#06122E] dark:text-white">
                Migrate SQLite to MySQL 8
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Test your target MySQL connection first. Default charset is{" "}
                <span className="font-mono font-semibold">utf8mb4</span>.
              </p>
            </div>
            <span className="rounded-full border border-cyan-200 bg-cyan-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-800 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-[#67F5FF]">
              utf8mb4_unicode_ci
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                MySQL Host
              </label>
              <input
                type="text"
                value={host}
                disabled={migrating}
                onChange={(e) => {
                  setHost(e.target.value);
                  invalidateTest();
                }}
                placeholder="127.0.0.1"
                className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Port
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                disabled={migrating}
                onChange={(e) => {
                  setPort(e.target.value);
                  invalidateTest();
                }}
                placeholder="3306"
                className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Database Name
              </label>
              <input
                type="text"
                value={database}
                disabled={migrating}
                onChange={(e) => {
                  setDatabase(e.target.value);
                  invalidateTest();
                }}
                placeholder="pingdart_mail"
                className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Username
              </label>
              <input
                type="text"
                value={user}
                disabled={migrating}
                onChange={(e) => {
                  setUser(e.target.value);
                  invalidateTest();
                }}
                placeholder="pingdart"
                className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  disabled={migrating}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    invalidateTest();
                  }}
                  placeholder="Enter MySQL password"
                  autoComplete="new-password"
                  className="w-full rounded-[8px] border border-slate-200 bg-white py-2 pr-9 pl-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-2 flex items-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={ssl}
                  disabled={migrating}
                  onChange={(e) => {
                    setSsl(e.target.checked);
                    invalidateTest();
                  }}
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Require SSL / TLS connection
              </label>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-white/10">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {testResult?.ok
                ? "Connection verified. Ready to migrate with these exact settings."
                : "Test Connection must pass before Migrate to MySQL is enabled."}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing || migrating}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                {testing ? "Testing..." : "Test Connection"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setConfirmOverwrite(false);
                  setShowConfirmModal(true);
                }}
                disabled={!canMigrate}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#67F5FF] dark:text-[#06122E]"
              >
                <Play className="h-3.5 w-3.5" />
                Migrate to MySQL
              </button>
            </div>
          </div>

          {/* Test Error */}
          {testError && (
            <div className="mt-4 rounded-[8px] border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <div className="flex items-center gap-2 font-bold">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>{testError}</span>
              </div>
            </div>
          )}

          {/* Test Result Details */}
          {testResult && (
            <div
              className={`mt-4 rounded-[8px] border p-4 text-xs ${
                testResult.ok
                  ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"
                  : "border-rose-200 bg-rose-50/70 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100"
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                {testResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                )}
                <span>
                  {testResult.ok
                    ? "MySQL Connection & Privilege Check Passed"
                    : testResult.errorMessage || "MySQL Connection Check Failed"}
                </span>
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-3 text-[11px]">
                <div>
                  <span className="font-semibold">Reachable:</span>{" "}
                  {testResult.reachable ? "Yes" : "No"}
                </div>
                <div>
                  <span className="font-semibold">MySQL Version:</span>{" "}
                  {testResult.mysqlVersion ?? "N/A"}
                </div>
                <div>
                  <span className="font-semibold">Database:</span>{" "}
                  {testResult.databaseCreated
                    ? "Created automatically"
                    : testResult.databaseExists
                    ? "Exists"
                    : "Missing"}
                </div>
              </div>

              <div className="mt-3">
                <div className="text-[11px] font-semibold">Required Privileges:</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {testResult.privileges.required.map((priv) => {
                    const has = testResult.privileges.granted.includes(priv);
                    return (
                      <span
                        key={priv}
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          has
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                            : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200"
                        }`}
                      >
                        {has ? "✓" : "✗"} {priv}
                      </span>
                    );
                  })}
                </div>
              </div>

              {testResult.hasConflicts && (
                <div className="mt-3 rounded-[8px] border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Target database already contains {testResult.conflictingTables.length}{" "}
                      existing table(s)
                    </span>
                  </div>
                  <div className="mt-1.5 max-h-24 overflow-y-auto font-mono text-[10px]">
                    {testResult.conflictingTables
                      .map((t) => `${t.name} (${t.rows} rows)`)
                      .join(", ")}
                  </div>
                  <div className="mt-1 text-[11px]">
                    You will be asked to explicitly confirm overwriting these tables before
                    migration starts.
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Migration Error */}
      {migrateError && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {migrateError}
        </div>
      )}

      {/* Live Migration Progress & Results */}
      {job && (
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#06122E] dark:text-white">
                {job.status === "running"
                  ? "Migration in Progress..."
                  : job.status === "completed"
                  ? "Migration Complete — Active Database is Now MySQL"
                  : "Migration Failed — Rolled Back to SQLite"}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Job ID: <span className="font-mono">{job.jobId}</span>
                {job.currentTable ? ` · Copying table: ${job.currentTable}` : ""}
              </p>
            </div>
            <span className="font-mono text-sm font-bold text-[#06122E] dark:text-[#67F5FF]">
              {job.percent}%
            </span>
          </div>

          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
            <div
              className={`h-full transition-all duration-300 ${
                job.status === "failed"
                  ? "bg-rose-500"
                  : job.status === "completed"
                  ? "bg-emerald-500"
                  : "bg-[#0891b2]"
              }`}
              style={{ width: `${job.percent}%` }}
            />
          </div>

          {/* Steps */}
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {job.steps.map((s) => (
              <div
                key={s.key}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-slate-100 bg-slate-50 px-3 py-2 dark:border-white/5 dark:bg-[#06131c]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {s.status === "running" && (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0891b2]" />
                  )}
                  {s.status === "done" && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  )}
                  {s.status === "failed" && (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                  )}
                  {(s.status === "pending" || s.status === "skipped") && (
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-slate-300 dark:bg-white/20" />
                  )}
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                    {s.label}
                  </span>
                </div>
                {s.detail && (
                  <span className="shrink-0 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    {s.detail}
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Per-table row progress */}
          {job.tables.length > 0 && (
            <div className="mt-4">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Table Copy Progress ({job.tables.filter((t) => t.status === "done").length}/
                {job.tables.length})
              </div>
              <div className="max-h-40 overflow-y-auto rounded-[8px] border border-slate-100 dark:border-white/10">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-[#06131c]">
                    <tr>
                      <th className="px-3 py-1.5 font-semibold">Table</th>
                      <th className="px-3 py-1.5 font-semibold">Rows Copied</th>
                      <th className="px-3 py-1.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {job.tables.map((t) => (
                      <tr key={t.table}>
                        <td className="px-3 py-1 font-mono">{t.table}</td>
                        <td className="px-3 py-1 font-mono">
                          {t.copied} / {t.total}
                        </td>
                        <td className="px-3 py-1 capitalize">{t.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Verification Summary */}
          {job.status === "completed" && (
            <div className="mt-4 rounded-[8px] border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100">
              <div className="font-bold">Verification &amp; Cutover Summary</div>
              <div className="mt-1 text-[11px]">
                All {job.verification.length} tables verified (row counts &amp; checksums matched:{" "}
                {job.verification.filter((v) => v.checksumMatch).length}/{job.verification.length}).
              </div>
              {job.backupPath && (
                <div className="mt-1 text-[11px]">
                  SQLite rollback backup saved at:{" "}
                  <span className="font-mono font-semibold">{job.backupPath}</span>
                </div>
              )}
              <div className="mt-1 text-[11px]">
                MySQL configuration is persisted in server runtime config. Restarts will stay on
                MySQL. If a separate Rust mail-engine or worker process is running, restart it so it
                connects to MySQL as well.
              </div>
            </div>
          )}

          {/* Failure / Rollback Summary */}
          {job.status === "failed" && (
            <div className="mt-4 rounded-[8px] border border-rose-200 bg-rose-50 p-4 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100">
              <div className="font-bold">Rollback Completed — App Remains on SQLite</div>
              <div className="mt-1 text-[11px]">{job.error}</div>
              {job.backupPath && (
                <div className="mt-1 text-[11px]">
                  SQLite backup preserved at:{" "}
                  <span className="font-mono font-semibold">{job.backupPath}</span>
                </div>
              )}
              {job.partialMysqlTables.length > 0 && (
                <div className="mt-1 text-[11px]">
                  Partial tables created on target MySQL ({job.partialMysqlTables.length}):{" "}
                  <span className="font-mono">{job.partialMysqlTables.join(", ")}</span>
                </div>
              )}
            </div>
          )}

          {/* Readable Log */}
          {job.logs.length > 0 && (
            <div className="mt-4">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Migration Log
              </div>
              <pre className="max-h-44 overflow-y-auto rounded-[8px] bg-[#06122E] p-3 font-mono text-[11px] leading-relaxed text-cyan-100">
                {job.logs.join("\n")}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-[8px] border border-slate-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-[#0b1d29]">
            <h3 className="text-base font-bold text-[#06122E] dark:text-white">
              Confirm SQLite to MySQL Migration
            </h3>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              Review the migration steps before switching{" "}
              <span className="font-semibold">PingMail</span> to{" "}
              <span className="font-mono font-semibold">
                {host}:{port}/{database}
              </span>
              :
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs text-slate-600 dark:text-slate-300">
              <li>A timestamped SQLite backup snapshot will be created first.</li>
              <li>Writes will be briefly paused while all application data is copied in batches.</li>
              <li>Row counts and checksums will be verified before switching to MySQL.</li>
              <li>
                The existing SQLite database file will be kept for rollback (never deleted).
              </li>
            </ul>

            {testResult?.hasConflicts && (
              <div className="mt-4 rounded-[8px] border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
                <div className="font-bold">
                  Target MySQL database has {testResult.conflictingTables.length} existing table(s)
                </div>
                <label className="mt-2 flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={confirmOverwrite}
                    onChange={(e) => setConfirmOverwrite(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-amber-600"
                  />
                  <span>
                    I explicitly confirm dropping and overwriting existing tables in{" "}
                    <span className="font-mono font-semibold">{database}</span>.
                  </span>
                </label>
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded-[8px] border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(testResult?.hasConflicts && !confirmOverwrite)}
                onClick={handleStartMigration}
                className="rounded-[8px] bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#67F5FF] dark:text-[#06122E]"
              >
                Start Migration
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rollback to SQLite Modal */}
      {showRollbackModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-[8px] border border-slate-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-[#0b1d29]">
            <h3 className="text-base font-bold text-[#06122E] dark:text-white">
              Rollback Database to SQLite
            </h3>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              Choose how you want to switch back to SQLite. Your MySQL data will not be deleted.
            </p>

            <div className="mt-4 space-y-2.5 text-xs">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-slate-200 p-3 dark:border-white/10">
                <input
                  type="radio"
                  name="rollbackMode"
                  checked={rollbackMode === "sync_from_mysql"}
                  onChange={() => setRollbackMode("sync_from_mysql")}
                  className="mt-0.5 accent-[#0891b2]"
                />
                <div>
                  <div className="font-bold text-[#06122E] dark:text-white">
                    Sync latest MySQL data to SQLite (Recommended)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Backs up the current SQLite file, copies all latest tables/rows from MySQL into
                    SQLite, and switches back to SQLite.
                  </div>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-slate-200 p-3 dark:border-white/10">
                <input
                  type="radio"
                  name="rollbackMode"
                  checked={rollbackMode === "keep_sqlite"}
                  onChange={() => setRollbackMode("keep_sqlite")}
                  className="mt-0.5 accent-[#0891b2]"
                />
                <div>
                  <div className="font-bold text-[#06122E] dark:text-white">
                    Switch to preserved SQLite file as-is
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Reverts immediately to the SQLite file as it was before migration. Any changes
                    made while on MySQL will stay in MySQL only.
                  </div>
                </div>
              </label>

              {Boolean(dbStatus?.sqliteRollback?.backups?.length) && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-slate-200 p-3 dark:border-white/10">
                  <input
                    type="radio"
                    name="rollbackMode"
                    checked={rollbackMode === "restore_backup"}
                    onChange={() => setRollbackMode("restore_backup")}
                    className="mt-0.5 accent-[#0891b2]"
                  />
                  <div className="w-full">
                    <div className="font-bold text-[#06122E] dark:text-white">
                      Restore from a pre-migration snapshot
                    </div>
                    <select
                      value={selectedBackupPath}
                      onChange={(e) => {
                        setRollbackMode("restore_backup");
                        setSelectedBackupPath(e.target.value);
                      }}
                      className="mt-1.5 w-full rounded-[8px] border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    >
                      {dbStatus?.sqliteRollback?.backups.map((b) => (
                        <option key={b.path} value={b.path}>
                          {b.name} ({formatBytes(b.sizeBytes)})
                        </option>
                      ))}
                    </select>
                  </div>
                </label>
              )}
            </div>

            {rollbackError && (
              <div className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                {rollbackError}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => setShowRollbackModal(false)}
                className="rounded-[8px] border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rollingBack || (rollbackMode === "restore_backup" && !selectedBackupPath)}
                onClick={handleRollbackToSqlite}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {rollingBack && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {rollingBack ? "Rolling back..." : "Confirm Rollback to SQLite"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
