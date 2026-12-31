"use client";

import { useCallback, useEffect, useState } from "react";
import { Cloud, Database, FolderKanban, HardDrive, Mail, RefreshCw, Search, Server } from "lucide-react";

interface MailboxUsageRow {
  id: string;
  email: string;
  quota_mb: number;
  used_bytes: number;
  message_count: number;
  status: "active" | "suspended";
}

interface StorageSummary {
  disk: {
    path: string;
    total_bytes: number;
    free_bytes: number;
    available_bytes: number;
    used_bytes: number;
  };
  storage_backend?: {
    driver: "local" | "aws_s3" | "gcs" | "pingdart_cloud" | "custom_s3";
    disable_local_storage: boolean;
    bucket: string;
    endpoint: string;
  };
  mailboxes: {
    count: number;
    allocated_mb: number;
    used_bytes: number;
    message_count: number;
  };
  rust_engine: {
    status: string;
    url: string;
  };
}

type StorageDriver = "local" | "aws_s3" | "gcs" | "pingdart_cloud" | "custom_s3";

const DRIVER_PRESETS: Record<
  StorageDriver,
  { label: string; endpoint: string; region: string }
> = {
  local: { label: "Local Server Disk", endpoint: "", region: "" },
  aws_s3: { label: "AWS S3", endpoint: "https://s3.amazonaws.com", region: "us-east-1" },
  gcs: {
    label: "Google Cloud Storage",
    endpoint: "https://storage.googleapis.com",
    region: "auto",
  },
  pingdart_cloud: {
    label: "PingDart Cloud",
    endpoint: "https://storage.pingdart.com",
    region: "global",
  },
  custom_s3: {
    label: "Custom S3 (R2 / MinIO / B2)",
    endpoint: "https://s3.example.com",
    region: "us-east-1",
  },
};

interface AdminDriveUserRow {
  mailbox_id: string;
  email: string;
  display_name: string;
  mailbox_status: "active" | "suspended";
  allocated_bytes: number;
  used_bytes: number;
  remaining_bytes: number;
  over_quota_bytes: number;
  percent_used: number;
  level: "normal" | "warning" | "critical" | "full";
  status_label: string;
  file_count: number;
  trashed_bytes: number;
}

const DRIVE_PRESETS: { label: string; value: number; unit: "MB" | "GB" }[] = [
  { label: "100 MB", value: 100, unit: "MB" },
  { label: "500 MB", value: 500, unit: "MB" },
  { label: "1 GB", value: 1, unit: "GB" },
  { label: "5 GB", value: 5, unit: "GB" },
  { label: "10 GB", value: 10, unit: "GB" },
];

function bytesToBestUnit(bytes: number): { value: number; unit: "MB" | "GB" } {
  const gb = 1024 * 1024 * 1024;
  if (bytes >= gb && bytes % gb === 0) {
    return { value: bytes / gb, unit: "GB" };
  }
  return { value: Math.max(1, Math.round(bytes / (1024 * 1024))), unit: "MB" };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function MailboxQuotaPanel() {
  const [tab, setTab] = useState<"quotas" | "drive" | "remote">("quotas");
  const [mailboxes, setMailboxes] = useState<MailboxUsageRow[]>([]);
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quotaInput, setQuotaInput] = useState<number>(5120);
  const [saving, setSaving] = useState(false);

  // Drive Quotas state
  const [driveUsers, setDriveUsers] = useState<AdminDriveUserRow[]>([]);
  const [driveTotals, setDriveTotals] = useState({ allocated: 0, used: 0, defaultBytes: 1024 * 1024 * 1024 });
  const [driveSearch, setDriveSearch] = useState("");
  const [driveSort, setDriveSort] = useState<"email_asc" | "usage_desc" | "usage_asc">("usage_desc");
  const [driveEditId, setDriveEditId] = useState<string | null>(null);
  const [driveEditVal, setDriveEditVal] = useState<number>(1);
  const [driveEditUnit, setDriveEditUnit] = useState<"MB" | "GB">("GB");
  const [driveDefaultVal, setDriveDefaultVal] = useState<number>(1);
  const [driveDefaultUnit, setDriveDefaultUnit] = useState<"MB" | "GB">("GB");
  const [driveNotice, setDriveNotice] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);

  const [cfg, setCfg] = useState({
    driver: "local" as StorageDriver,
    disable_local_storage: false,
    local_path: "",
    endpoint: "https://s3.amazonaws.com",
    region: "us-east-1",
    bucket: "",
    prefix: "mail-blobs/",
    access_key: "",
    secret_key: "",
    has_secret_key: false,
  });
  const [cfgNotice, setCfgNotice] = useState<string | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);

  const loadDriveQuotas = useCallback(async () => {
    const params = new URLSearchParams({ sort: driveSort });
    if (driveSearch.trim()) params.set("search", driveSearch.trim());
    const res = await fetch(`/api/v1/admin/drive-quotas?${params.toString()}`)
      .then((r) => r.json())
      .catch(() => null);
    if (res?.success) {
      setDriveUsers(res.data.users ?? []);
      setDriveTotals({
        allocated: Number(res.data.total_allocated_bytes ?? 0),
        used: Number(res.data.total_used_bytes ?? 0),
        defaultBytes: Number(res.data.default_quota_bytes ?? 1024 * 1024 * 1024),
      });
      const best = bytesToBestUnit(Number(res.data.default_quota_bytes ?? 1024 * 1024 * 1024));
      setDriveDefaultVal(best.value);
      setDriveDefaultUnit(best.unit);
    }
  }, [driveSearch, driveSort]);

  const loadData = useCallback(async () => {
    const [mbRes, stRes, cfgRes] = await Promise.all([
      fetch("/api/v1/mailboxes?limit=50").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/server/storage").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/server/storage/config").then((r) => r.json()).catch(() => null),
    ]);
    if (mbRes?.success) setMailboxes(mbRes.data.mailboxes);
    if (stRes?.success) setStorage(stRes.data);
    if (cfgRes?.success && cfgRes.data.config) {
      setCfg((prev) => ({ ...prev, ...cfgRes.data.config }));
    }
    await loadDriveQuotas();
  }, [loadDriveQuotas]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const diskUsedPct =
    storage && storage.disk.total_bytes > 0
      ? Math.min(100, Math.round((storage.disk.used_bytes / storage.disk.total_bytes) * 100))
      : 0;

  const activeDriver = storage?.storage_backend?.driver ?? "local";

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Storage &amp; Quota Accounting
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitor server storage, configure remote object storage (AWS S3, Google Cloud, PingDart Cloud), and manage mailbox quotas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex gap-1 rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
            <button
              type="button"
              onClick={() => setTab("quotas")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "quotas"
                  ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              Mail Quotas
            </button>
            <button
              type="button"
              onClick={() => setTab("drive")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "drive"
                  ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5" />
              Drive Quotas
            </button>
            <button
              type="button"
              onClick={() => setTab("remote")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "remote"
                  ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              Remote Storage Setup
            </button>
          </div>

          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Server Disk & Active Storage Backend Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Mail Storage</span>
            <Cloud className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
          </div>
          <div className="mt-2 text-lg font-bold text-[#06122E] dark:text-white">
            {DRIVER_PRESETS[activeDriver]?.label ?? "Local Server Disk"}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-400">
            {activeDriver === "local"
              ? storage
                ? `${formatBytes(storage.disk.available_bytes)} free / ${formatBytes(storage.disk.total_bytes)} (${diskUsedPct}%)`
                : "Local disk"
              : storage?.storage_backend?.disable_local_storage
              ? `Remote Only · ${storage.storage_backend.bucket}`
              : `Bucket: ${storage?.storage_backend?.bucket}`}
          </div>
        </div>

        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Allocated Quota</span>
            <Database className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
          </div>
          <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
            {storage ? formatBytes(storage.mailboxes.allocated_mb * 1024 * 1024) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {storage ? `Across ${storage.mailboxes.count} mailboxes` : "Loading..."}
          </div>
        </div>

        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Actual Mail Used</span>
            <Mail className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
          </div>
          <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
            {storage ? formatBytes(storage.mailboxes.used_bytes) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {storage ? `${storage.mailboxes.message_count} stored messages (all folders)` : "Loading..."}
          </div>
        </div>

        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Rust Engine (:8080)</span>
            <Server className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${
                storage?.rust_engine.status === "healthy"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                  : "border-slate-200 bg-slate-100 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  storage?.rust_engine.status === "healthy" ? "bg-emerald-500" : "bg-slate-400"
                }`}
              />
              {storage?.rust_engine.status ?? "checking..."}
            </span>
          </div>
          <div className="mt-1.5 truncate font-mono text-[11px] text-slate-400">
            {storage?.rust_engine.url ?? "http://127.0.0.1:8080"}
          </div>
        </div>
      </div>

      {tab === "drive" ? (
        <div className="space-y-4">
          {/* Default Drive Allocation Card */}
          <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
                  Default Drive Allocation for New Users
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Newly created mailboxes automatically receive this PingMail Drive storage limit. Current default:{" "}
                  <strong className="text-[#0891b2] dark:text-[#67F5FF]">
                    {formatBytes(driveTotals.defaultBytes)}
                  </strong>
                  {" · "}Total Drive Allocated:{" "}
                  <strong>{formatBytes(driveTotals.allocated)}</strong>
                  {" · "}Total Drive Used:{" "}
                  <strong>{formatBytes(driveTotals.used)}</strong>
                </p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSaving(true);
                  setDriveError(null);
                  setDriveNotice(null);
                  try {
                    const res = await fetch("/api/v1/admin/drive-quotas", {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ value: driveDefaultVal, unit: driveDefaultUnit }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setDriveNotice(
                        `Default Drive allocation updated to ${driveDefaultVal} ${driveDefaultUnit}.`
                      );
                      await loadDriveQuotas();
                    } else {
                      setDriveError(res?.error?.message ?? "Failed to update default Drive allocation.");
                    }
                  } finally {
                    setSaving(false);
                  }
                }}
                className="flex flex-wrap items-center gap-2"
              >
                {DRIVE_PRESETS.map((p) => (
                  <button
                    key={`def-${p.label}`}
                    type="button"
                    onClick={() => {
                      setDriveDefaultVal(p.value);
                      setDriveDefaultUnit(p.unit);
                    }}
                    className={`border px-2.5 py-1 text-[11px] font-semibold transition ${
                      driveDefaultVal === p.value && driveDefaultUnit === p.unit
                        ? "border-[#06122E] bg-[#06122E] text-[#67F5FF] dark:border-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={driveDefaultVal}
                  onChange={(e) => setDriveDefaultVal(Number(e.target.value))}
                  className="w-20 border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <select
                  value={driveDefaultUnit}
                  onChange={(e) => setDriveDefaultUnit(e.target.value === "GB" ? "GB" : "MB")}
                  className="border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                >
                  <option value="MB">MB</option>
                  <option value="GB">GB</option>
                </select>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-[#06122E] px-3.5 py-1.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
                >
                  Save Default
                </button>
              </form>
            </div>
          </div>

          {driveError && (
            <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              {driveError}
            </div>
          )}
          {driveNotice && (
            <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              {driveNotice}
            </div>
          )}

          {/* Per-User Drive Allocation Table */}
          <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Per-User PingMail Drive Storage ({driveUsers.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={driveSearch}
                    onChange={(e) => setDriveSearch(e.target.value)}
                    placeholder="Search user email or name..."
                    className="w-56 border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <select
                  value={driveSort}
                  onChange={(e) =>
                    setDriveSort(
                      e.target.value as "email_asc" | "usage_desc" | "usage_asc"
                    )
                  }
                  className="border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                >
                  <option value="usage_desc">Sort: Usage % (High → Low)</option>
                  <option value="usage_asc">Sort: Usage % (Low → High)</option>
                  <option value="email_asc">Sort: Email (A → Z)</option>
                </select>
              </div>
            </div>

            {driveUsers.length === 0 ? (
              <div className="rounded-[8px] border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-white/10">
                No matching users found.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-white/5">
                {driveUsers.map((u) => {
                  const barColor =
                    u.level === "full" || u.level === "critical"
                      ? "bg-rose-500"
                      : u.level === "warning"
                      ? "bg-amber-500"
                      : "bg-[#0891b2] dark:bg-[#67F5FF]";
                  const badgeClass =
                    u.level === "full"
                      ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                      : u.level === "critical"
                      ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                      : u.level === "warning"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                      : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300";

                  return (
                    <li key={u.mailbox_id} className="py-3.5 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {u.email}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
                              {u.status_label}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Used: <strong>{formatBytes(u.used_bytes)}</strong> · Allocated:{" "}
                            <strong>{formatBytes(u.allocated_bytes)}</strong> · Remaining:{" "}
                            <strong>{formatBytes(u.remaining_bytes)}</strong> ({u.percent_used.toFixed(1)}%)
                            {" · "}
                            {u.file_count} active files
                            {u.trashed_bytes > 0 ? ` (${formatBytes(u.trashed_bytes)} in Trash)` : ""}
                          </div>
                        </div>

                        {driveEditId === u.mailbox_id ? (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              setSaving(true);
                              setDriveError(null);
                              setDriveNotice(null);
                              try {
                                const res = await fetch(`/api/v1/admin/drive-quotas/${u.mailbox_id}`, {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ value: driveEditVal, unit: driveEditUnit }),
                                }).then((r) => r.json());
                                if (res?.success) {
                                  setDriveNotice(
                                    `Updated Drive allocation for ${u.email} to ${driveEditVal} ${driveEditUnit}.`
                                  );
                                  setDriveEditId(null);
                                  await loadDriveQuotas();
                                } else {
                                  setDriveError(res?.error?.message ?? "Failed to update Drive quota.");
                                }
                              } finally {
                                setSaving(false);
                              }
                            }}
                            className="flex flex-wrap items-center gap-1.5"
                          >
                            {DRIVE_PRESETS.map((p) => (
                              <button
                                key={`${u.mailbox_id}-${p.label}`}
                                type="button"
                                onClick={() => {
                                  setDriveEditVal(p.value);
                                  setDriveEditUnit(p.unit);
                                }}
                                className={`border px-2 py-1 text-[10px] font-semibold ${
                                  driveEditVal === p.value && driveEditUnit === p.unit
                                    ? "border-[#06122E] bg-[#06122E] text-[#67F5FF] dark:border-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                                    : "border-slate-200 bg-white text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                                }`}
                              >
                                {p.label}
                              </button>
                            ))}
                            <input
                              type="number"
                              min={1}
                              step="any"
                              value={driveEditVal}
                              onChange={(e) => setDriveEditVal(Number(e.target.value))}
                              className="w-20 border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            />
                            <select
                              value={driveEditUnit}
                              onChange={(e) => setDriveEditUnit(e.target.value === "GB" ? "GB" : "MB")}
                              className="border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                            >
                              <option value="MB">MB</option>
                              <option value="GB">GB</option>
                            </select>
                            <button
                              type="submit"
                              disabled={saving}
                              className="bg-[#06122E] px-3 py-1 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                            >
                              {saving ? "Saving..." : "Save"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDriveEditId(null);
                                setDriveError(null);
                              }}
                              className="border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              const best = bytesToBestUnit(u.allocated_bytes);
                              setDriveEditId(u.mailbox_id);
                              setDriveEditVal(best.value);
                              setDriveEditUnit(best.unit);
                              setDriveError(null);
                              setDriveNotice(null);
                            }}
                            className="border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                          >
                            Edit Drive Space
                          </button>
                        )}
                      </div>
                      <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${Math.min(100, u.percent_used)}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : tab === "remote" ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            setCfgError(null);
            setCfgNotice(null);
            try {
              const res = await fetch("/api/v1/server/storage/config", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(cfg),
              }).then((r) => r.json());
              if (res?.success) {
                setCfg((prev) => ({ ...prev, ...res.data.config }));
                setCfgNotice(
                  `Saved ${DRIVER_PRESETS[cfg.driver].label}. ${
                    cfg.driver !== "local"
                      ? `Endpoint reachable: ${res.data.remote_reachable ? "Yes" : "No"} · Rust Engine synced: ${res.data.synced_to_rust ? "Yes" : "No"}`
                      : "Using local server disk."
                  }`
                );
                await loadData();
              } else {
                setCfgError(res?.error?.message ?? "Failed to save storage configuration.");
              }
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4 rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
        >
          <div>
            <div className="font-bold text-[#06122E] dark:text-white">
              Primary Mail &amp; Attachment Storage Provider
            </div>
            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
              Choose where all incoming/outgoing emails and attachments are stored. Enable remote-only mode to avoid storing mail blobs on your VPS local disk.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {(Object.keys(DRIVER_PRESETS) as StorageDriver[]).map((driverKey) => (
              <button
                key={driverKey}
                type="button"
                onClick={() => {
                  const preset = DRIVER_PRESETS[driverKey];
                  setCfg((prev) => ({
                    ...prev,
                    driver: driverKey,
                    disable_local_storage: driverKey !== "local",
                    endpoint: preset.endpoint || prev.endpoint,
                    region: preset.region || prev.region,
                  }));
                }}
                className={`border px-3 py-2 text-xs font-semibold transition ${
                  cfg.driver === driverKey
                    ? "border-[#06122E] bg-[#06122E] text-[#67F5FF] dark:border-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                }`}
              >
                {DRIVER_PRESETS[driverKey].label}
              </button>
            ))}
          </div>

          {cfg.driver === "local" ? (
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Local Mail Storage Directory
              </label>
              <input
                type="text"
                value={cfg.local_path}
                onChange={(e) => setCfg({ ...cfg, local_path: e.target.value })}
                placeholder="/var/lib/pingmail/mail"
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Endpoint URL
                  </label>
                  <input
                    type="url"
                    required
                    value={cfg.endpoint}
                    onChange={(e) => setCfg({ ...cfg, endpoint: e.target.value })}
                    className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Region
                  </label>
                  <input
                    type="text"
                    value={cfg.region}
                    onChange={(e) => setCfg({ ...cfg, region: e.target.value })}
                    className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Bucket / Container Name
                  </label>
                  <input
                    type="text"
                    required
                    value={cfg.bucket}
                    onChange={(e) => setCfg({ ...cfg, bucket: e.target.value })}
                    placeholder="pingmail-mail-storage"
                    className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Object Key Prefix
                  </label>
                  <input
                    type="text"
                    value={cfg.prefix}
                    onChange={(e) => setCfg({ ...cfg, prefix: e.target.value })}
                    placeholder="mail-blobs/"
                    className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Access Key / API Key
                  </label>
                  <input
                    type="text"
                    value={cfg.access_key}
                    onChange={(e) => setCfg({ ...cfg, access_key: e.target.value })}
                    className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Secret Key
                  </label>
                  <input
                    type="password"
                    value={cfg.secret_key}
                    onChange={(e) => setCfg({ ...cfg, secret_key: e.target.value })}
                    placeholder={cfg.has_secret_key ? "•••••••• (saved)" : "Enter secret key"}
                    className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-800 dark:text-white">
                <input
                  type="checkbox"
                  checked={cfg.disable_local_storage}
                  onChange={(e) =>
                    setCfg({ ...cfg, disable_local_storage: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Remote Storage Only (Save all emails &amp; attachments on remote server only, not local disk)
              </label>
            </div>
          )}

          {cfgError && <p className="font-medium text-rose-600">{cfgError}</p>}
          {cfgNotice && <p className="font-medium text-emerald-600">{cfgNotice}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="bg-[#06122E] px-6 py-2.5 font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
            >
              {saving ? "Saving & Testing..." : "Save & Test Storage"}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Mailbox Storage &amp; Quota Usage ({mailboxes.length})
          </div>

          {mailboxes.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-white/10">
              No mailboxes provisioned yet. Create a mailbox in <strong>Mailboxes</strong> to allocate storage quota.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {mailboxes.map((mb) => {
                const quotaBytes = mb.quota_mb * 1024 * 1024;
                const pct = quotaBytes > 0 ? Math.min(100, (mb.used_bytes / quotaBytes) * 100) : 0;
                const exceeded = mb.used_bytes >= quotaBytes;

                return (
                  <li key={mb.id} className="py-3.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white">{mb.email}</span>
                        <span className="ml-2 text-slate-500 dark:text-slate-400">
                          {formatBytes(mb.used_bytes)} / {mb.quota_mb.toLocaleString()} MB (
                          {pct.toFixed(1)}%) · {mb.message_count} msgs
                        </span>
                        {exceeded && (
                          <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                            Quota Exceeded
                          </span>
                        )}
                      </div>

                      {editingId === mb.id ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            setSaving(true);
                            try {
                              await fetch(`/api/v1/mailboxes/${mb.id}`, {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ quota_mb: quotaInput }),
                              });
                              setEditingId(null);
                              await loadData();
                            } finally {
                              setSaving(false);
                            }
                          }}
                          className="flex items-center gap-2"
                        >
                          <input
                            type="number"
                            min={50}
                            value={quotaInput}
                            onChange={(e) => setQuotaInput(Number(e.target.value))}
                            className="w-28 border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                          />
                          <button
                            type="submit"
                            disabled={saving}
                            className="bg-[#06122E] px-3.5 py-1.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                          >
                            {saving ? "Saving..." : "Save MB"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(mb.id);
                            setQuotaInput(mb.quota_mb);
                          }}
                          className="border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                        >
                          Edit Quota
                        </button>
                      )}
                    </div>
                    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all ${
                          exceeded ? "bg-rose-500" : "bg-[#0891b2] dark:bg-[#67F5FF]"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
