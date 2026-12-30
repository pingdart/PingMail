"use client";

import { useCallback, useEffect, useState } from "react";
import { HardDrive } from "lucide-react";

interface MailboxUsageRow {
  id: string;
  email: string;
  quota_mb: number;
  used_bytes: number;
  message_count: number;
  status: "active" | "suspended";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function MailboxQuotaPanel() {
  const [mailboxes, setMailboxes] = useState<MailboxUsageRow[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quotaInput, setQuotaInput] = useState<number>(5120);

  const loadMailboxes = useCallback(async () => {
    const res = await fetch("/api/v1/mailboxes?limit=25")
      .then((r) => r.json())
      .catch(() => null);
    if (res?.success) {
      setMailboxes(res.data.mailboxes);
    }
  }, []);

  useEffect(() => {
    loadMailboxes();
  }, [loadMailboxes]);

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <HardDrive className="h-3.5 w-3.5 text-cyan-700 dark:text-[#67F5FF]" />
        Mailbox Storage & Quota Usage
      </div>

      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        {mailboxes.length === 0 ? (
          <p className="text-xs text-slate-500">No mailboxes provisioned yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {mailboxes.map((mb) => {
              const quotaBytes = mb.quota_mb * 1024 * 1024;
              const pct = quotaBytes > 0 ? Math.min(100, (mb.used_bytes / quotaBytes) * 100) : 0;
              const exceeded = mb.used_bytes >= quotaBytes;

              return (
                <li key={mb.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold">{mb.email}</span>
                      <span className="ml-2 text-slate-500">
                        {formatBytes(mb.used_bytes)} / {mb.quota_mb} MB ({pct.toFixed(1)}%) ·{" "}
                        {mb.message_count} msgs
                      </span>
                      {exceeded && (
                        <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                          Quota Exceeded
                        </span>
                      )}
                    </div>

                    {editingId === mb.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          await fetch(`/api/v1/mailboxes/${mb.id}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ quota_mb: quotaInput }),
                          });
                          setEditingId(null);
                          await loadMailboxes();
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="number"
                          min={50}
                          value={quotaInput}
                          onChange={(e) => setQuotaInput(Number(e.target.value))}
                          className="w-24 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                        />
                        <button
                          type="submit"
                          className="rounded bg-indigo-600 px-2.5 py-1 text-xs text-white"
                        >
                          Save MB
                        </button>
                      </form>
                    ) : (
                      <button
                        onClick={() => {
                          setEditingId(mb.id);
                          setQuotaInput(mb.quota_mb);
                        }}
                        className="rounded border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700"
                      >
                        Edit Quota
                      </button>
                    )}
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                    <div
                      className={`h-full ${exceeded ? "bg-rose-500" : "bg-[#06122E] dark:bg-[#67F5FF]"}`}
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
