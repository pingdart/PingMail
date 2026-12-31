"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArchiveRestore,
  Cloud,
  Database,
  HardDrive,
  RefreshCw,
  Server,
  Sliders,
  Webhook,
} from "lucide-react";
import { DatabaseMigrationTab } from "./DatabaseMigrationTab";

interface BackupRow {
  id: string;
  backup_type: string;
  status: string;
  archive_path?: string;
  manifest_sha256: string;
  created_at: string;
}

interface BackupTargetsForm {
  auto_backup_enabled: boolean;
  schedule_time_utc: string;
  retention_days: number;
  encrypt_backups: boolean;
  local_path: string;
  s3_enabled: boolean;
  s3_endpoint: string;
  s3_region: string;
  s3_bucket: string;
  s3_prefix: string;
  s3_access_key: string;
  s3_secret_key: string;
  has_s3_secret_key?: boolean;
  ftp_enabled: boolean;
  ftp_protocol: "ftp" | "ftps" | "sftp";
  ftp_host: string;
  ftp_port: number;
  ftp_username: string;
  ftp_password: string;
  has_ftp_password?: boolean;
  ftp_remote_path: string;
  webhook_enabled: boolean;
  webhook_url: string;
  webhook_method: "POST" | "PUT";
  webhook_auth_header: string;
  has_webhook_auth_header?: boolean;
}

interface AdvancedSettingsForm {
  mail_hostname: string;
  timezone: string;
  max_message_size_mb: number;
  smtp_smarthost: string;
  enforce_tls: boolean;
  rate_limit_per_minute: number;
}

export function SystemOpsPanel() {
  const [tab, setTab] = useState<"backups" | "targets" | "advanced" | "database">("backups");
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [edition, setEdition] = useState<"free" | "basic" | "pro">("free");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [targets, setTargets] = useState<BackupTargetsForm>({
    auto_backup_enabled: true,
    schedule_time_utc: "02:00",
    retention_days: 30,
    encrypt_backups: true,
    local_path: "",
    s3_enabled: false,
    s3_endpoint: "https://s3.amazonaws.com",
    s3_region: "us-east-1",
    s3_bucket: "",
    s3_prefix: "pingmail-backups/",
    s3_access_key: "",
    s3_secret_key: "",
    ftp_enabled: false,
    ftp_protocol: "sftp",
    ftp_host: "",
    ftp_port: 22,
    ftp_username: "",
    ftp_password: "",
    ftp_remote_path: "/backups/pingmail",
    webhook_enabled: false,
    webhook_url: "",
    webhook_method: "POST",
    webhook_auth_header: "",
  });

  const [adv, setAdv] = useState<AdvancedSettingsForm>({
    mail_hostname: "mail.company.com",
    timezone: "UTC",
    max_message_size_mb: 25,
    smtp_smarthost: "",
    enforce_tls: true,
    rate_limit_per_minute: 60,
  });

  const loadAll = useCallback(async () => {
    const [bRes, tRes, sRes, lRes] = await Promise.all([
      fetch("/api/v1/system/backups").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/system/backups/settings").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/system/settings").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/license").then((r) => r.json()).catch(() => null),
    ]);
    if (bRes?.success) setBackups(bRes.data.backups);
    if (tRes?.success && tRes.data.settings) setTargets((prev) => ({ ...prev, ...tRes.data.settings }));
    if (sRes?.success && sRes.data.settings) setAdv((prev) => ({ ...prev, ...sRes.data.settings }));
    if (lRes?.success) setEdition(lRes.data.license?.edition ?? "free");
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const runBackup = async (backupType: "manual" | "scheduled") => {
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/system/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup_type: backupType }),
      });
      const data = await res.json();
      if (data.success) {
        const deliv = (data.data.backup.deliveries ?? [])
          .map((d: { target: string; status: string }) => `${d.target}: ${d.status}`)
          .join(" · ");
        setStatusMsg(`Backup ${data.data.backup.id.slice(0, 8)} created (${deliv})`);
        await loadAll();
      } else {
        setErrorMsg(data.error?.message ?? "Backup failed.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            System, Backups &amp; Advanced Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure daily scheduled backups to AWS S3, FTP/SFTP, or custom APIs, and manage advanced mail server settings.
          </p>
        </div>

        <div className="inline-flex flex-wrap gap-1 rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
          {(
            [
              ["backups", "Backups & Snapshots", ArchiveRestore],
              ["targets", "S3 / FTP / API Targets", Cloud],
              ["advanced", "Advanced Settings", Sliders],
              ["database", "Database / MySQL Migration", Database],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setErrorMsg(null);
                setStatusMsg(null);
              }}
              className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold transition ${
                tab === key
                  ? "bg-[#06122E] text-[#67F5FF] shadow-xs dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* TAB 1: Backups & Snapshots */}
      {tab === "backups" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <div>
                <strong>Daily Schedule:</strong>{" "}
                {edition === "free"
                  ? "Locked on Free Plan (Upgrade to Basic or Enterprise)"
                  : targets.auto_backup_enabled
                  ? `Enabled at ${targets.schedule_time_utc} UTC (${targets.retention_days}d retention)`
                  : "Disabled"}
              </div>
              <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-slate-500">
                <span>Local: Active</span>
                <span>· AWS S3: {targets.s3_enabled ? "Enabled" : "Off"}</span>
                <span>· {targets.ftp_protocol.toUpperCase()}: {targets.ftp_enabled ? "Enabled" : "Off"}</span>
                <span>· API Webhook: {targets.webhook_enabled ? "Enabled" : "Off"}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || edition === "free"}
                title={edition === "free" ? "Requires Basic or Enterprise plan" : undefined}
                onClick={() => runBackup("scheduled")}
                className="border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
              >
                Run Daily Backup Now
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBackup("manual")}
                className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                Create Manual Backup
              </button>
            </div>
          </div>

          <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Snapshot History ({backups.length})
            </div>
            {backups.length === 0 ? (
              <p className="text-slate-500">No backup snapshots recorded yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-white/5">
                {backups.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          {b.id.slice(0, 8)}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-white/10 dark:text-slate-200">
                          {b.backup_type}
                        </span>
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                          {b.status}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-400">
                        sha256: {b.manifest_sha256?.slice(0, 28)}... · {b.created_at}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg(null);
                        setStatusMsg(null);
                        const res = await fetch("/api/v1/system/backups/restore", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ backup_id: b.id }),
                        });
                        const data = await res.json();
                        if (data.success) {
                          setStatusMsg(`Snapshot ${b.id.slice(0, 8)} passed restore safety check.`);
                        } else {
                          setErrorMsg(data.error?.message ?? "Restore blocked.");
                        }
                      }}
                      className="border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                    >
                      Verify Restore
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Backup Targets (Daily Schedule, AWS S3, FTP/SFTP, Custom API) */}
      {tab === "targets" && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErrorMsg(null);
            setStatusMsg(null);
            try {
              const res = await fetch("/api/v1/system/backups/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(targets),
              });
              const data = await res.json();
              if (data.success) {
                setTargets((prev) => ({ ...prev, ...data.data.settings }));
                setStatusMsg("Backup targets & daily schedule saved.");
              } else {
                setErrorMsg(data.error?.message ?? "Failed to save backup settings.");
              }
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {/* Daily Auto-Backup Schedule */}
          {edition === "free" && (
            <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <strong>Free Plan:</strong> Manual local snapshots are included. Upgrade to{" "}
              <strong>Basic (₹999/mo)</strong> or <strong>Enterprise (₹2,999/mo)</strong> to enable daily scheduled backups, AWS S3, FTP/SFTP, and REST API uploads.
            </div>
          )}
          <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <HardDrive className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                Daily Automatic Backup &amp; Local Storage
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={targets.auto_backup_enabled}
                  onChange={(e) =>
                    setTargets({ ...targets, auto_backup_enabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Enable Daily Backup
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Daily Run Time (UTC)
                </label>
                <input
                  type="time"
                  value={targets.schedule_time_utc}
                  onChange={(e) =>
                    setTargets({ ...targets, schedule_time_utc: e.target.value })
                  }
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Retention (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={targets.retention_days}
                  onChange={(e) =>
                    setTargets({ ...targets, retention_days: Number(e.target.value) })
                  }
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Local Snapshot Directory
                </label>
                <input
                  type="text"
                  value={targets.local_path}
                  onChange={(e) => setTargets({ ...targets, local_path: e.target.value })}
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* AWS S3 / S3-Compatible */}
          <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Cloud className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                AWS S3 / S3-Compatible (R2, MinIO, Spaces)
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={targets.s3_enabled}
                  onChange={(e) => setTargets({ ...targets, s3_enabled: e.target.checked })}
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Enable S3 Upload
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  S3 Endpoint URL
                </label>
                <input
                  type="text"
                  value={targets.s3_endpoint}
                  onChange={(e) => setTargets({ ...targets, s3_endpoint: e.target.value })}
                  placeholder="https://s3.amazonaws.com"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Region
                </label>
                <input
                  type="text"
                  value={targets.s3_region}
                  onChange={(e) => setTargets({ ...targets, s3_region: e.target.value })}
                  placeholder="us-east-1"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Bucket Name
                </label>
                <input
                  type="text"
                  value={targets.s3_bucket}
                  onChange={(e) => setTargets({ ...targets, s3_bucket: e.target.value })}
                  placeholder="pingmail-backups"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Key Prefix
                </label>
                <input
                  type="text"
                  value={targets.s3_prefix}
                  onChange={(e) => setTargets({ ...targets, s3_prefix: e.target.value })}
                  placeholder="pingmail-backups/"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Access Key ID
                </label>
                <input
                  type="text"
                  value={targets.s3_access_key}
                  onChange={(e) => setTargets({ ...targets, s3_access_key: e.target.value })}
                  placeholder="AKIA..."
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Secret Access Key
                </label>
                <input
                  type="password"
                  value={targets.s3_secret_key}
                  onChange={(e) => setTargets({ ...targets, s3_secret_key: e.target.value })}
                  placeholder={targets.has_s3_secret_key ? "•••••••• (saved)" : "Enter secret key"}
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* FTP / FTPS / SFTP */}
          <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Server className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                FTP / FTPS / SFTP Remote Server
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={targets.ftp_enabled}
                  onChange={(e) => setTargets({ ...targets, ftp_enabled: e.target.checked })}
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Enable FTP/SFTP Upload
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Protocol
                </label>
                <select
                  value={targets.ftp_protocol}
                  onChange={(e) =>
                    setTargets({
                      ...targets,
                      ftp_protocol: e.target.value as "ftp" | "ftps" | "sftp",
                    })
                  }
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                >
                  <option value="sftp">SFTP (SSH)</option>
                  <option value="ftps">FTPS (TLS)</option>
                  <option value="ftp">FTP</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Host
                </label>
                <input
                  type="text"
                  value={targets.ftp_host}
                  onChange={(e) => setTargets({ ...targets, ftp_host: e.target.value })}
                  placeholder="backup.company.com"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Port
                </label>
                <input
                  type="number"
                  value={targets.ftp_port}
                  onChange={(e) => setTargets({ ...targets, ftp_port: Number(e.target.value) })}
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Username
                </label>
                <input
                  type="text"
                  value={targets.ftp_username}
                  onChange={(e) => setTargets({ ...targets, ftp_username: e.target.value })}
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Password
                </label>
                <input
                  type="password"
                  value={targets.ftp_password}
                  onChange={(e) => setTargets({ ...targets, ftp_password: e.target.value })}
                  placeholder={targets.has_ftp_password ? "•••••••• (saved)" : "Enter password"}
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Remote Directory
                </label>
                <input
                  type="text"
                  value={targets.ftp_remote_path}
                  onChange={(e) => setTargets({ ...targets, ftp_remote_path: e.target.value })}
                  placeholder="/backups/pingmail"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Custom API / Webhook Upload */}
          <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Webhook className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
                Custom REST API / Webhook Target
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={targets.webhook_enabled}
                  onChange={(e) =>
                    setTargets({ ...targets, webhook_enabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Enable API Upload
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  API Endpoint URL
                </label>
                <input
                  type="url"
                  value={targets.webhook_url}
                  onChange={(e) => setTargets({ ...targets, webhook_url: e.target.value })}
                  placeholder="https://api.company.com/v1/backups/ingest"
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  HTTP Method
                </label>
                <select
                  value={targets.webhook_method}
                  onChange={(e) =>
                    setTargets({
                      ...targets,
                      webhook_method: e.target.value as "POST" | "PUT",
                    })
                  }
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                >
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Authorization Header (Bearer / API Key)
                </label>
                <input
                  type="password"
                  value={targets.webhook_auth_header}
                  onChange={(e) =>
                    setTargets({ ...targets, webhook_auth_header: e.target.value })
                  }
                  placeholder={
                    targets.has_webhook_auth_header
                      ? "•••••••• (saved)"
                      : "Bearer your-api-token"
                  }
                  className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || edition === "free"}
              className="bg-[#06122E] px-6 py-2.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
            >
              {busy ? "Saving..." : "Save Backup Targets & Schedule"}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: Advanced Server Settings */}
      {tab === "advanced" && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErrorMsg(null);
            setStatusMsg(null);
            try {
              const res = await fetch("/api/v1/system/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(adv),
              });
              const data = await res.json();
              if (data.success) {
                setStatusMsg("Advanced server settings saved.");
              } else {
                setErrorMsg(data.error?.message ?? "Failed to save settings.");
              }
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4 rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Mail Server Hostname (FQDN)
              </label>
              <input
                type="text"
                value={adv.mail_hostname}
                onChange={(e) => setAdv({ ...adv, mail_hostname: e.target.value })}
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Timezone
              </label>
              <input
                type="text"
                value={adv.timezone}
                onChange={(e) => setAdv({ ...adv, timezone: e.target.value })}
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Max Message Size (MB)
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={adv.max_message_size_mb}
                onChange={(e) =>
                  setAdv({ ...adv, max_message_size_mb: Number(e.target.value) })
                }
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                SMTP Smarthost Fallback (Optional)
              </label>
              <input
                type="text"
                value={adv.smtp_smarthost}
                onChange={(e) => setAdv({ ...adv, smtp_smarthost: e.target.value })}
                placeholder="smtp.sendgrid.net:587"
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                API / Auth Rate Limit (req/min)
              </label>
              <input
                type="number"
                min={10}
                max={5000}
                value={adv.rate_limit_per_minute}
                onChange={(e) =>
                  setAdv({ ...adv, rate_limit_per_minute: Number(e.target.value) })
                }
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={adv.enforce_tls}
                  onChange={(e) => setAdv({ ...adv, enforce_tls: e.target.checked })}
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Enforce TLS for SMTP / IMAP / POP3
              </label>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="bg-[#06122E] px-6 py-2.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
            >
              {busy ? "Saving..." : "Save Advanced Settings"}
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: Database / MySQL Migration */}
      {tab === "database" && <DatabaseMigrationTab />}
    </section>
  );
}
