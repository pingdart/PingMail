"use client";

import { useCallback, useEffect, useState } from "react";
import { Globe, KeyRound, RefreshCw, ShieldCheck, Trash2, Plus } from "lucide-react";

interface DomainItem {
  id: string;
  domain: string;
  status: "pending_dns" | "ready" | "suspended";
  dns_status: string;
  is_default: boolean;
  daily_send_limit: number;
  verified_at: string | null;
}

interface DnsRecordItem {
  record_type: string;
  host: string;
  expected_value: string;
  priority: number | null;
  note: string;
}

interface DkimKeyItem {
  id: string;
  selector: string;
  algorithm: "rsa2048" | "ed25519";
  dns_txt_value: string;
  is_active: boolean;
}

interface DiagnosticCheck {
  type: string;
  status: "passed" | "warning" | "failed";
  message: string;
}

export function DomainManager() {
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newDomain, setNewDomain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [records, setRecords] = useState<DnsRecordItem[]>([]);
  const [dkimKeys, setDkimKeys] = useState<DkimKeyItem[]>([]);
  const [checks, setChecks] = useState<DiagnosticCheck[] | null>(null);
  const [algorithm, setAlgorithm] = useState<"rsa2048" | "ed25519">("rsa2048");
  const [activeTab, setActiveTab] = useState<"dns" | "dkim" | "diagnostics">("dns");

  const loadDomains = useCallback(async () => {
    const res = await fetch("/api/v1/domains").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setDomains(res.data.domains);
      if (!selectedId && res.data.domains.length > 0) {
        setSelectedId(res.data.domains[0].id);
      }
    }
  }, [selectedId]);

  const loadDomainDetails = useCallback(async (id: string) => {
    const [dnsRes, dkimRes] = await Promise.all([
      fetch(`/api/v1/domains/${id}/dns-records`).then((r) => r.json()).catch(() => null),
      fetch(`/api/v1/domains/${id}/dkim`).then((r) => r.json()).catch(() => null),
    ]);
    if (dnsRes?.success) setRecords(dnsRes.data.records);
    if (dkimRes?.success) setDkimKeys(dkimRes.data.keys);
    setChecks(null);
  }, []);

  useEffect(() => {
    loadDomains();
  }, [loadDomains]);

  useEffect(() => {
    if (selectedId) loadDomainDetails(selectedId);
  }, [selectedId, loadDomainDetails]);

  const selectedDomain = domains.find((d) => d.id === selectedId) ?? null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Domain Management & DNS Automation
        </h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            const res = await fetch("/api/v1/domains", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ domain: newDomain }),
            });
            const data = await res.json();
            if (data.success) {
              setNewDomain("");
              setSelectedId(data.data.domain.id);
              await loadDomains();
            } else {
              setError(data.error?.message ?? "Failed to add domain.");
            }
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            required
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="Add domain (e.g. company.com)"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-cyan-600 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
          <button
            type="submit"
            className="flex items-center gap-1 rounded-xl bg-[#06122E] px-3.5 py-1.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Domain
          </button>
        </form>
      </div>

      {error && <p className="text-xs text-rose-500">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        {/* Domain List */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-2 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          {domains.length === 0 ? (
            <p className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">No domains configured yet.</p>
          ) : (
            <ul className="space-y-1">
              {domains.map((d) => (
                <li key={d.id}>
                  <button
                    onClick={() => setSelectedId(d.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition ${
                      selectedId === d.id
                        ? "bg-cyan-50 font-semibold text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]"
                        : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-white/5"
                    }`}
                  >
                    <span className="truncate">{d.domain}</span>
                    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase dark:bg-white/10">
                      {d.status}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Domain Detail Panel */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          {!selectedDomain ? (
            <div className="flex h-40 items-center justify-center text-xs text-slate-400">
              Select or add a domain to manage DNS and DKIM
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold">{selectedDomain.domain}</h3>
                  <p className="text-xs text-slate-500">
                    DNS: {selectedDomain.dns_status} · Limit: {selectedDomain.daily_send_limit}/day
                    {selectedDomain.is_default ? " · Primary" : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!selectedDomain.is_default && (
                    <button
                      onClick={async () => {
                        await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ is_default: true }),
                        });
                        await loadDomains();
                      }}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700"
                    >
                      Set Primary
                    </button>
                  )}
                  <button
                    onClick={async () => {
                      const nextStatus =
                        selectedDomain.status === "suspended" ? "pending_dns" : "suspended";
                      await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ status: nextStatus }),
                      });
                      await loadDomains();
                    }}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700"
                  >
                    {selectedDomain.status === "suspended" ? "Enable" : "Suspend"}
                  </button>
                  <button
                    onClick={async () => {
                      const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                        method: "DELETE",
                      });
                      const data = await res.json();
                      if (data.success) {
                        setSelectedId(null);
                        await loadDomains();
                      } else {
                        setError(data.error?.message ?? "Delete failed.");
                      }
                    }}
                    className="rounded-lg border border-rose-200 px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Sub-tabs */}
              <div className="flex gap-2">
                {(
                  [
                    ["dns", "DNS Records", Globe],
                    ["dkim", "DKIM Keys", KeyRound],
                    ["diagnostics", "Live Diagnostics", ShieldCheck],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    onClick={() => setActiveTab(key)}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                      activeTab === key
                        ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {activeTab === "dns" && (
                <div className="space-y-2 overflow-x-auto">
                  <div className="flex justify-end">
                    <button
                      onClick={async () => {
                        const res = await fetch(`/api/v1/domains/${selectedDomain.id}/verify`, {
                          method: "POST",
                        });
                        const data = await res.json();
                        if (data.success) {
                          setError(data.data.message);
                          await loadDomains();
                        }
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium dark:border-slate-700"
                    >
                      Verify Ownership TXT
                    </button>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <tr>
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3">Host</th>
                        <th className="py-2">Expected Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {records.map((r) => (
                        <tr key={`${r.record_type}-${r.host}`}>
                          <td className="py-2 pr-3 font-semibold">{r.record_type}</td>
                          <td className="py-2 pr-3 font-mono text-[11px]">{r.host}</td>
                          <td className="max-w-md break-all py-2 font-mono text-[11px]">
                            {r.expected_value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === "dkim" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={algorithm}
                      onChange={(e) => setAlgorithm(e.target.value as "rsa2048" | "ed25519")}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="rsa2048">RSA-2048 (Recommended)</option>
                      <option value="ed25519">Ed25519</option>
                    </select>
                    <button
                      onClick={async () => {
                        await fetch(`/api/v1/domains/${selectedDomain.id}/dkim/generate`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ algorithm }),
                        });
                        await loadDomainDetails(selectedDomain.id);
                      }}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white"
                    >
                      Generate Key
                    </button>
                    <button
                      onClick={async () => {
                        await fetch(`/api/v1/domains/${selectedDomain.id}/dkim/rotate`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ algorithm }),
                        });
                        await loadDomainDetails(selectedDomain.id);
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
                    >
                      Rotate Selector
                    </button>
                  </div>

                  {dkimKeys.length === 0 ? (
                    <p className="text-xs text-slate-500">No DKIM keys generated yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {dkimKeys.map((k) => (
                        <li
                          key={k.id}
                          className="rounded-lg border border-slate-100 p-3 text-xs dark:border-slate-800"
                        >
                          <div className="flex items-center justify-between font-medium">
                            <span>
                              Selector: <code>{k.selector}</code> ({k.algorithm})
                            </span>
                            <span className="text-emerald-600">
                              {k.is_active ? "Active" : "Retired"}
                            </span>
                          </div>
                          <p className="mt-1 break-all font-mono text-[11px] text-slate-500">
                            {k.dns_txt_value}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {activeTab === "diagnostics" && (
                <div className="space-y-3">
                  <button
                    onClick={async () => {
                      const res = await fetch(`/api/v1/domains/${selectedDomain.id}/dns-check`, {
                        method: "POST",
                      });
                      const data = await res.json();
                      if (data.success) {
                        setChecks(data.data.checks);
                        await loadDomains();
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Run Live DNS Check
                  </button>
                  {checks && (
                    <ul className="space-y-1.5">
                      {checks.map((c, idx) => (
                        <li
                          key={`${c.type}-${idx}`}
                          className="flex items-start justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
                        >
                          <div>
                            <span className="font-semibold">{c.type}:</span> {c.message}
                          </div>
                          <span
                            className={`ml-2 rounded px-1.5 py-0.5 text-[10px] uppercase ${
                              c.status === "passed"
                                ? "bg-emerald-100 text-emerald-700"
                                : c.status === "warning"
                                ? "bg-amber-100 text-amber-700"
                                : "bg-rose-100 text-rose-700"
                            }`}
                          >
                            {c.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
