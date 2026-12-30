"use client";

import { useCallback, useEffect, useState } from "react";
import { Award } from "lucide-react";

export function LicensePanel() {
  const [edition, setEdition] = useState("free");
  const [installationId, setInstallationId] = useState("");
  const [limits, setLimits] = useState({ max_domains: 1, max_mailboxes: 10 });
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/license").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setInstallationId(res.data.installation_id);
      setEdition(res.data.license.edition ?? "free");
      setLimits({
        max_domains: res.data.license.max_domains ?? 1,
        max_mailboxes: res.data.license.max_mailboxes ?? 10,
      });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <Award className="h-3.5 w-3.5 text-cyan-700 dark:text-[#67F5FF]" />
        Edition & Offline License
      </div>
      <div className="rounded-[8px] border border-slate-200 bg-white p-4 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold uppercase">{edition} Edition</span>
            <span className="ml-2 text-slate-500">
              Limits: {limits.max_domains} domains · {limits.max_mailboxes} mailboxes · Install ID:{" "}
              <code>{installationId || "..."}</code>
            </span>
          </div>
          {edition !== "free" && (
            <button
              onClick={async () => {
                await fetch("/api/v1/license", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "deactivate" }),
                });
                await load();
              }}
              className="rounded border border-slate-200 px-2.5 py-1 dark:border-slate-700"
            >
              Deactivate
            </button>
          )}
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setMessage(null);
            const res = await fetch("/api/v1/license", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "activate", signed_token: token }),
            });
            const data = await res.json();
            if (data.success) {
              setToken("");
              setMessage(`Activated ${data.data.edition} edition.`);
              await load();
            } else {
              setMessage(data.error?.message ?? "Activation failed.");
            }
          }}
          className="mt-3 flex gap-2"
        >
          <input
            type="text"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste signed Ed25519 license token..."
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-900 outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
          <button type="submit" className="rounded-lg bg-[#06122E] px-3.5 py-1.5 font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]">
            Activate
          </button>
        </form>
        {message && <p className="mt-2 text-indigo-600">{message}</p>}
      </div>
    </section>
  );
}
