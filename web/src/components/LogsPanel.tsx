"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileText, RefreshCw, Search } from "lucide-react";

interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata?: unknown;
  created_at: string;
}

export function LogsPanel() {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/system/logs?q=${encodeURIComponent(query)}`)
      .then((r) => r.json())
      .catch(() => null);
    if (res?.success) setLogs(res.data.logs);
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(logs, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pingmail-audit-logs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Logs &amp; Audit Trail
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Search administrative, authentication, delivery, backup, and security audit logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter action or target..."
              className="w-full border border-slate-200 bg-white pl-10 pr-3.5 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            />
          </div>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="inline-flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            <Download className="h-3.5 w-3.5" /> Export JSON
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        {logs.length === 0 ? (
          <div className="flex flex-col items-center py-10 text-xs text-slate-400">
            <FileText className="h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2">No audit logs matched.</p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500 dark:border-white/10">
              <tr>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 pr-3 font-mono font-semibold text-slate-800 dark:text-white">
                    {l.action}
                    {l.metadata ? (
                      <div className="mt-0.5 max-w-md truncate font-sans text-[10px] font-normal text-slate-400">
                        {typeof l.metadata === "string" ? l.metadata : JSON.stringify(l.metadata)}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                    {l.target_type ?? "-"} {l.target_id ? `(${l.target_id.slice(0, 12)})` : ""}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400">
                    {l.actor_id ? l.actor_id.slice(0, 10) : "system"}
                  </td>
                  <td className="py-2.5 font-mono text-[11px] text-slate-500">{l.created_at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
