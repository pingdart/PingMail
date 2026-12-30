"use client";

import { useCallback, useEffect, useState } from "react";
import { ArchiveRestore, RefreshCw } from "lucide-react";

interface BackupRow {
  id: string;
  backup_type: string;
  status: string;
  manifest_sha256: string;
  created_at: string;
}

export function SystemOpsPanel() {
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadBackups = useCallback(async () => {
    const res = await fetch("/api/v1/system/backups").then((r) => r.json()).catch(() => null);
    if (res?.success) setBackups(res.data.backups);
  }, []);

  useEffect(() => {
    loadBackups();
  }, [loadBackups]);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <ArchiveRestore className="h-3.5 w-3.5 text-cyan-700 dark:text-[#67F5FF]" />
          Coordinated Backups & Recovery
        </div>
        <button
          onClick={async () => {
            setStatusMsg(null);
            const res = await fetch("/api/v1/system/backups", { method: "POST" });
            const data = await res.json();
            if (data.success) {
              setStatusMsg(`Backup created (${data.data.backup.id.slice(0, 8)})`);
              await loadBackups();
            }
          }}
          className="flex items-center gap-1 rounded-lg bg-[#06122E] px-3 py-1.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Create Coordinated Backup
        </button>
      </div>

      <div className="rounded-[8px] border border-slate-200 bg-white p-4 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        {statusMsg && <p className="mb-2 text-indigo-600">{statusMsg}</p>}
        {backups.length === 0 ? (
          <p className="text-slate-500">No backup snapshots recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {backups.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-semibold">{b.id.slice(0, 8)}</span> · {b.backup_type} ·{" "}
                  <span className="uppercase">{b.status}</span>
                  <div className="font-mono text-[10px] text-slate-400">
                    sha256: {b.manifest_sha256?.slice(0, 24)}...
                  </div>
                </div>
                <button
                  onClick={async () => {
                    const res = await fetch("/api/v1/system/backups/restore", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ backup_id: b.id }),
                    });
                    const data = await res.json();
                    setStatusMsg(
                      data.success
                        ? `Snapshot ${b.id.slice(0, 8)} passed restore safety check.`
                        : data.error?.message ?? "Restore blocked."
                    );
                  }}
                  className="rounded border border-slate-200 px-2.5 py-1 dark:border-slate-700"
                >
                  Verify Restore
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
