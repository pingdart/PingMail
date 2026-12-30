"use client";

import { useCallback, useEffect, useState } from "react";
import { Key, Plus, Trash2 } from "lucide-react";

interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
}

export function ApiKeysPanel() {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [apiAccess, setApiAccess] = useState(false);
  const [edition, setEdition] = useState("free");
  const [name, setName] = useState("");
  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/system/api-keys").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setKeys(res.data.keys);
      setApiAccess(Boolean(res.data.api_access));
      setEdition(res.data.edition ?? "free");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
          REST API Keys &amp; Integrations
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Generate SHA-256 hashed API keys for automation, monitoring, and external integrations.
        </p>
      </div>

      {!apiAccess && (
        <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <strong>{edition.toUpperCase()} Plan:</strong> REST API key creation is disabled on the Free plan. Upgrade to <strong>Basic (₹999/mo)</strong> or <strong>Enterprise (₹2,999/mo)</strong> in <strong>Licensing</strong> to enable API access.
        </div>
      )}

      {newRawKey && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 p-4 text-xs dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <div className="font-bold text-emerald-800 dark:text-emerald-200">
            Copy your new API key now (shown once):
          </div>
          <code className="mt-1.5 block break-all rounded bg-white p-2 font-mono text-[11px] text-slate-900 dark:bg-[#06131c] dark:text-[#67F5FF]">
            {newRawKey}
          </code>
        </div>
      )}

      {error && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="space-y-4 rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            setNewRawKey(null);
            const res = await fetch("/api/v1/system/api-keys", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name }),
            }).then((r) => r.json());
            if (res?.success) {
              setName("");
              setNewRawKey(res.data.key.raw_key);
              await load();
            } else {
              setError(res?.error?.message ?? "Failed to create API key.");
            }
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            type="text"
            required
            disabled={!apiAccess}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key label (e.g. Billing Automation)"
            className="flex-1 border border-slate-200 bg-white px-3.5 text-xs disabled:opacity-50 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
          <button
            type="submit"
            disabled={!apiAccess}
            className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 font-semibold text-[#67F5FF] disabled:opacity-45 dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            <Plus className="h-3.5 w-3.5" /> Generate API Key
          </button>
        </form>

        {keys.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-slate-400">
            <Key className="h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2">No API keys created yet.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center justify-between py-2.5">
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">{k.name}</span>
                  <span className="ml-2 font-mono text-[11px] text-slate-500">{k.prefix}...</span>
                  <div className="text-[11px] text-slate-400">Created {k.created_at}</div>
                </div>
                <button
                  type="button"
                  data-icon-btn
                  onClick={async () => {
                    await fetch(`/api/v1/system/api-keys?id=${k.id}`, { method: "DELETE" });
                    await load();
                  }}
                  className="flex h-8 w-8 items-center justify-center border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-500/30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
