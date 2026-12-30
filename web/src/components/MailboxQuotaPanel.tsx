"use client";

import { useCallback, useEffect, useState } from "react";
import { Cloud, Database, HardDrive, Mail, RefreshCw, Server } from "lucide-react";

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function MailboxQuotaPanel() {
  const [tab, setTab] = useState<"quotas" | "remote">("quotas");
  const [mailboxes, setMailboxes] = useState<MailboxUsageRow[]>([]);
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quotaInput, setQuotaInput] = useState<number>(5120);
  const [saving, setSaving] = useState(false);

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
  }, []);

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
              Quotas &amp; Usage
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
            {storage ? `${storage.mailboxes.message_count} stored messages` : "Loading..."}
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

      {tab === "remote" ? (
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
