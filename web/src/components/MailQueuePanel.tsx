"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw, Search, Send, XCircle } from "lucide-react";

interface QueueRow {
  id: string;
  message_id: string;
  recipient: string;
  trace_id: string;
  delivery_engine?: string;
  status: string;
  attempt_count: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
}

export function MailQueuePanel() {
  const [items, setItems] = useState<QueueRow[]>([]);
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    delivering: 0,
    delivered: 0,
    failed: 0,
    dlq: 0,
  });
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    const res = await fetch(
      `/api/v1/mail/queue?status=${encodeURIComponent(statusFilter)}&q=${encodeURIComponent(query)}`
    )
      .then((r) => r.json())
      .catch(() => null);
    if (res?.success) {
      setItems(res.data.items);
      setCounts(res.data.counts);
    }
  }, [statusFilter, query]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const act = async (id: string, action: "retry" | "cancel") => {
    setNotice(null);
    const res = await fetch("/api/v1/mail/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    }).then((r) => r.json());
    if (res?.success) {
      setNotice(`Queue item ${id.slice(0, 8)} ${action === "retry" ? "re-queued" : "cancelled"}.`);
      await loadQueue();
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Mail Queue &amp; Message Tracking
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inspect outbound delivery queue, retries, dead-letter queue (DLQ), and trace IDs (metadata only).
          </p>
        </div>
        <button
          type="button"
          onClick={loadQueue}
          className="inline-flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh Queue
        </button>
      </div>

      {/* Queue Counters */}
      <div className="grid gap-3 sm:grid-cols-5">
        {[
          ["Pending", counts.pending, "text-amber-600"],
          ["Delivering", counts.delivering, "text-cyan-600"],
          ["Delivered", counts.delivered, "text-emerald-600"],
          ["Failed", counts.failed, "text-rose-600"],
          ["Dead-Letter (DLQ)", counts.dlq, "text-rose-700"],
        ].map(([label, val, color]) => (
          <div
            key={String(label)}
            className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {label}
            </div>
            <div className={`mt-1.5 text-xl font-bold ${color}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1 rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
          {["all", "pending", "delivering", "delivered", "failed", "dlq"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3.5 py-1.5 text-xs font-semibold capitalize transition ${
                statusFilter === st
                  ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search recipient, trace ID, or message ID..."
            className="w-full border border-slate-200 bg-white pl-10 pr-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
        </div>
      </div>

      {notice && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <div className="overflow-x-auto rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        {items.length === 0 ? (
          <div className="flex flex-col items-center py-10 text-center text-xs text-slate-400">
            <Send className="h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2 font-medium text-slate-600 dark:text-slate-300">
              No messages in queue matching filter.
            </p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500 dark:border-white/10">
              <tr>
                <th className="py-2 pr-3">Recipient</th>
                <th className="py-2 pr-3">Trace / Message ID</th>
                <th className="py-2 pr-3">Engine</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Attempts</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="py-3 pr-3 font-medium text-slate-900 dark:text-white">
                    {item.recipient}
                    {item.last_error && (
                      <div className="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-rose-500">{item.last_error}</div>
                    )}
                  </td>
                  <td className="py-3 pr-3 font-mono text-[11px] text-slate-500">
                    <div>trace: {item.trace_id.slice(0, 12)}</div>
                    <div>msg: {item.message_id.slice(0, 12)}</div>
                  </td>
                  <td className="py-3 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        item.delivery_engine === "nextjs-fallback"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                          : "bg-cyan-50 text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]"
                      }`}
                    >
                      {item.delivery_engine ?? "rust"}
                    </span>
                  </td>
                  <td className="py-3 pr-3">
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase dark:bg-white/10">
                      {item.status}
                    </span>
                  </td>
                  <td className="py-3 pr-3 text-slate-500">{item.attempt_count}</td>
                  <td className="py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => act(item.id, "retry")}
                        className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                      >
                        <RotateCcw className="h-3 w-3" /> Retry
                      </button>
                      <button
                        type="button"
                        onClick={() => act(item.id, "cancel")}
                        className="inline-flex items-center gap-1 border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-[#06131c] dark:text-rose-400"
                      >
                        <XCircle className="h-3 w-3" /> Cancel
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
