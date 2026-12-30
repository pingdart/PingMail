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
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        <Award className="h-3.5 w-3.5 text-[#00d2e6]" />
        Edition & Offline License
      </div>
      <div className="rounded-2xl border border-white/10 bg-[#0b1d29]/90 p-4 text-xs">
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
            className="flex-1 rounded-xl border border-white/10 bg-[#06131c] px-3 py-1.5 font-mono text-[11px] text-white outline-none focus:border-[#00d2e6]"
          />
          <button type="submit" className="rounded-full bg-[#00d2e6] px-4 py-1.5 font-semibold text-[#04151f] hover:bg-[#22e0f2]">
            Activate
          </button>
        </form>
        {message && <p className="mt-2 text-indigo-600">{message}</p>}
      </div>
    </section>
  );
}
