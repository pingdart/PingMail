"use client";

import { useCallback, useEffect, useState } from "react";
import { Database, HardDrive, Mail, RefreshCw, Server } from "lucide-react";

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function MailboxQuotaPanel() {
  const [mailboxes, setMailboxes] = useState<MailboxUsageRow[]>([]);
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quotaInput, setQuotaInput] = useState<number>(5120);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    const [mbRes, stRes] = await Promise.all([
      fetch("/api/v1/mailboxes?limit=50").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/server/storage").then((r) => r.json()).catch(() => null),
    ]);
    if (mbRes?.success) setMailboxes(mbRes.data.mailboxes);
    if (stRes?.success) setStorage(stRes.data);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const diskUsedPct =
    storage && storage.disk.total_bytes > 0
      ? Math.min(100, Math.round((storage.disk.used_bytes / storage.disk.total_bytes) * 100))
      : 0;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Storage &amp; Quota Accounting
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Monitor server disk capacity, Rust Mail Engine (:8080) status, and per-mailbox storage allocations.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Storage
        </button>
      </div>

      {/* Server Disk & Allocation Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Server Disk Total</span>
            <HardDrive className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
          </div>
          <div className="mt-2 text-xl font-bold text-[#06122E] dark:text-white">
            {storage ? formatBytes(storage.disk.total_bytes) : "—"}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-slate-400">
            {storage ? `${formatBytes(storage.disk.available_bytes)} free (${diskUsedPct}% used)` : "Loading..."}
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

      {/* Per-Mailbox Quota Table */}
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
    </section>
  );
}
