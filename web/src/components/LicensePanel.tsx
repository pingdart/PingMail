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
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
        <Award className="h-3.5 w-3.5 text-indigo-500" />
        Edition & Offline License
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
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
            className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-800"
          />
          <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-white">
            Activate
          </button>
        </form>
        {message && <p className="mt-2 text-indigo-600">{message}</p>}
      </div>
    </section>
  );
}
