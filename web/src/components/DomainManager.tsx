"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  XCircle,
} from "lucide-react";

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

function StatusPill({ status }: { status: DomainItem["status"] }) {
  const styles =
    status === "ready"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
      : status === "suspended"
        ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300";

  const label =
    status === "ready" ? "Ready" : status === "suspended" ? "Suspended" : "Pending DNS";

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${styles}`}>
      <span
        className={`h-1.5 w-1.5 rounded-full ${status === "ready"
            ? "bg-emerald-500"
            : status === "suspended"
              ? "bg-rose-500"
              : "bg-amber-500"
          }`}
      />
      {label}
    </span>
  );
}

let cachedDomains: DomainItem[] = [];
let cachedSelectedDomainId: string | null = null;

export function DomainManager() {
  const [domains, setDomains] = useState<DomainItem[]>(cachedDomains);
  const [selectedId, setSelectedId] = useState<string | null>(
    cachedSelectedDomainId ?? cachedDomains[0]?.id ?? null
  );
  const [newDomain, setNewDomain] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingDomain, setEditingDomain] = useState<{
    id: string;
    domain: string;
    daily_send_limit: number;
  } | null>(null);

  const [records, setRecords] = useState<DnsRecordItem[]>([]);
  const [dkimKeys, setDkimKeys] = useState<DkimKeyItem[]>([]);
  const [checks, setChecks] = useState<DiagnosticCheck[] | null>(null);
  const [checkingDns, setCheckingDns] = useState(false);
  const [verifyingTxt, setVerifyingTxt] = useState(false);
  const [dkimBusy, setDkimBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [algorithm, setAlgorithm] = useState<"rsa2048" | "ed25519">("rsa2048");
  const [activeTab, setActiveTab] = useState<"dns" | "dkim" | "diagnostics">("dns");

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const loadDomains = useCallback(async () => {
    const res = await fetch("/api/v1/domains").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      const list = res.data.domains as DomainItem[];
      cachedDomains = list;
      setDomains(list);
      if (list.length > 0) {
        setSelectedId((prev) => {
          const next = prev && list.some((d) => d.id === prev) ? prev : list[0].id;
          cachedSelectedDomainId = next;
          return next;
        });
      }
    }
  }, []);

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
  const hasActiveDkim = dkimKeys.some((k) => k.is_active);
  const isVerified = selectedDomain?.dns_status === "verified";

  return (
    <section className="space-y-5">
      {/* Page Header & Add Domain Form */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Domains &amp; DNS Automation
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Connect your email domains, copy DNS records to your DNS provider, and verify DKIM &amp; deliverability.
          </p>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            setNotice(null);
            setAdding(true);
            try {
              const res = await fetch("/api/v1/domains", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ domain: newDomain }),
              });
              const data = await res.json();
              if (data.success) {
                setNewDomain("");
                setSelectedId(data.data.domain.id);
                setNotice(`Added ${data.data.domain.domain}. Copy its DNS records below.`);
                await loadDomains();
              } else {
                setError(data.error?.message ?? "Failed to add domain.");
              }
            } finally {
              setAdding(false);
            }
          }}
          className="flex w-full flex-wrap items-center gap-2 sm:w-auto"
        >
          <input
            type="text"
            required
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="e.g. company.com"
            className="w-full border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder-slate-400 outline-none focus:border-[#0891b2] sm:w-64 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
          <button
            type="submit"
            disabled={adding}
            className="flex items-center gap-1.5 bg-[#06122E] px-5 py-2.5 text-xs font-semibold text-[#67F5FF] shadow-xs hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            <Plus className="h-4 w-4" />
            {adding ? "Adding..." : "Add Domain"}
          </button>
        </form>
      </div>

      {error && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[290px_1fr]">
        {/* Left: Connected Domains List */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-3 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-2.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Connected Domains ({domains.length})
            </span>
          </div>

          {domains.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-slate-200 p-6 text-center dark:border-white/10">
              <Globe className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
              <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                No domains yet
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                Enter your domain above to auto-generate MX, SPF, DKIM, and DMARC records.
              </p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {domains.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    data-card-btn
                    onClick={() => {
                      setSelectedId(d.id);
                      setError(null);
                      setNotice(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-[8px] border px-3 py-2.5 text-left transition ${selectedId === d.id
                        ? "border-[#0891b2] bg-cyan-50/70 dark:border-[#67F5FF]/50 dark:bg-cyan-500/10"
                        : "border-transparent hover:bg-slate-50 dark:hover:bg-white/5"
                      }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate text-xs font-bold text-slate-900 dark:text-white">
                        <span className="truncate">{d.domain}</span>
                        {d.is_default && (
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                        )}
                      </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {d.daily_send_limit.toLocaleString()} emails/day
                      </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                    </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                    <StatusPill status={d.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Right: Selected Domain Workspace */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          {!selectedDomain ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center text-center">
              <Globe className="h-9 w-9 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Select or add a domain
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                Choose a domain on the left or add a new domain to view DNS setup instructions, DKIM keys, and live diagnostics.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Domain Header & Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-white/10">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-[#06122E] dark:text-white">
                      {selectedDomain.domain}
                    </h2>
                    <StatusPill status={selectedDomain.status} />
                    {selectedDomain.is_default && (
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                        Primary Domain
                      </span>
                    )}
                  </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    DNS Verification:{" "}
                    <strong className="capitalize text-slate-700 dark:text-slate-200">
                      {selectedDomain.dns_status.replace(/_/g, " ")}
                    </strong>{" "}
                    · Daily Send Limit:{" "}
                    <strong className="text-slate-700 dark:text-slate-200">
                      {selectedDomain.daily_send_limit.toLocaleString()}/day
                    </strong>
                  </p>
                </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setEditingDomain({
                        id: selectedDomain.id,
                        domain: selectedDomain.domain,
                        daily_send_limit: selectedDomain.daily_send_limit,
                      })
                    }
                    className="flex items-center gap-1.5 border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit Domain
                  </button>
                  {!selectedDomain.is_default && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ is_default: true }),
                        });
                        setNotice(`${selectedDomain.domain} set as primary domain.`);
                        await loadDomains();
                      }}
                      className="border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                    >
                      Set Primary
                    </button>
                  )}
                  <button
                    type="button"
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
                    className="border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                  >
                    {selectedDomain.status === "suspended" ? "Enable Domain" : "Suspend"}
                  </button>
                  <button
                    type="button"
                    data-icon-btn
                    title="Delete domain"
                    onClick={async () => {
                      setError(null);
                      setNotice(null);
                      const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                        method: "DELETE",
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNotice(`Deleted ${selectedDomain.domain}.`);
                        setSelectedId(null);
                        await loadDomains();
                      } else {
                        setError(data.error?.message ?? "Delete failed.");
                      }
                    }}
                    className="flex h-[42px] w-[42px] items-center justify-center border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-[#06131c] dark:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* 3-Step Guided Setup Strip */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                {[
                  {
                    step: "1. Add DNS Records",
                    done: records.length > 0,
                    hint: `${records.length} records ready to copy`,
                    tab: "dns" as const,
                  },
                  {
                    step: "2. Generate DKIM Key",
                    done: hasActiveDkim,
                    hint: hasActiveDkim ? "Active signing key ready" : "Generate RSA-2048 key",
                    tab: "dkim" as const,
                  },
                  {
                    step: "3. Verify & Check DNS",
                    done: isVerified,
                    hint: isVerified ? "Ownership & DNS verified" : "Run TXT & live check",
                    tab: "diagnostics" as const,
                  },
                ].map((item) => (
                  <button
                    key={item.step}
                    type="button"
                    data-card-btn
                    onClick={() => setActiveTab(item.tab)}
                    className="flex items-center gap-2.5 rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-left transition hover:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c]/60"
                  >
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${item.done ? "text-emerald-500" : "text-slate-300 dark:text-slate-600"
                        }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-white">
                        {item.step}
                      </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {item.hint}
                      </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                    </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                  </button>
                ))}
              </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Segmented Sub-tabs */}
              <div className="inline-flex flex-wrap gap-1 rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
                {(
                  [
                    ["dns", "DNS Records", Globe],
                    ["dkim", "DKIM Keys", KeyRound],
                    ["diagnostics", "Live Diagnostics", ShieldCheck],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold transition ${activeTab === key
                        ? "bg-[#06122E] text-[#67F5FF] shadow-xs dark:bg-[#67F5FF] dark:text-[#06122E]"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                      }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Tab 1: DNS Records */}
              {activeTab === "dns" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-cyan-100 bg-cyan-50/50 px-4 py-3 text-xs dark:border-cyan-500/20 dark:bg-cyan-500/5">
                    <span className="text-slate-600 dark:text-slate-300">
                      Copy each record below into your DNS provider (Cloudflare, Namecheap, Route53), then click <strong>Verify Ownership TXT</strong>.
                    </span>
                    <button
                      type="button"
                      disabled={verifyingTxt}
                      onClick={async () => {
                        setError(null);
                        setNotice(null);
                        setVerifyingTxt(true);
                        try {
                          const res = await fetch(
                            `/api/v1/domains/${selectedDomain.id}/verify`,
                            { method: "POST" }
                          );
                          const data = await res.json();
                          if (data.success) {
                            setNotice(data.data.message);
                            await loadDomains();
                          } else {
                            setError(data.error?.message ?? "Verification failed.");
                          }
                        } finally {
                          setVerifyingTxt(false);
                        }
                      }}
                      className="shrink-0 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      {verifyingTxt ? "Verifying..." : "Verify Ownership TXT"}
                    </button>
                  </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

                  <div className="overflow-x-auto rounded-[8px] border border-slate-200 dark:border-white/10">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
                        <tr>
                          <th className="px-3.5 py-2.5">Type</th>
                          <th className="px-3.5 py-2.5">Host / Name</th>
                          <th className="px-3.5 py-2.5">Value</th>
                          <th className="px-3.5 py-2.5 text-right">Copy</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {records.map((r) => {
                          const rowKey = `${r.record_type}-${r.host}`;
                          return (
                            <tr key={rowKey} className="hover:bg-slate-50/60 dark:hover:bg-white/[0.02]">
                              <td className="px-3.5 py-3 align-top">
                                <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-[#06122E] dark:bg-white/10 dark:text-[#67F5FF]">
                                  {r.record_type}
                                </span>
                                {r.priority !== null && (
                                  <div className="mt-1 text-[10px] text-slate-400">
                                    Priority {r.priority}
                                  </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                                )}
                              </td>
                              <td className="px-3.5 py-3 align-top font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                {r.host}
                              </td>
                              <td className="max-w-md px-3.5 py-3 align-top">
                                <div className="break-all font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                  {r.expected_value}
                                </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                                {r.note && (
                                  <div className="mt-1 text-[11px] text-slate-400">{r.note}</div>
                                )}
                              </td>
                              <td className="px-3.5 py-3 text-right align-top">
                                <button
                                  type="button"
                                  data-icon-btn
                                  onClick={() => copyText(rowKey, r.expected_value)}
                                  className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                                >
                                  {copiedKey === rowKey ? (
                                    <>
                                      <Check className="h-3 w-3 text-emerald-500" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      Copy
                                    </>
                                  )}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              )}

              {/* Tab 2: DKIM Keys */}
              {activeTab === "dkim" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-slate-200 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-[#06131c]/60">
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      <strong className="text-slate-800 dark:text-white">DKIM Email Signing:</strong>{" "}
                      RSA-2048 offers universal compatibility; Ed25519 is compact and modern. Private keys are AES-256-GCM encrypted at rest.
                    </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={algorithm}
                        onChange={(e) => setAlgorithm(e.target.value as "rsa2048" | "ed25519")}
                        className="border border-slate-200 bg-white px-3 text-xs text-slate-800 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                      >
                        <option value="rsa2048">RSA-2048 (Recommended)</option>
                        <option value="ed25519">Ed25519</option>
                      </select>
                      <button
                        type="button"
                        disabled={dkimBusy}
                        onClick={async () => {
                          setDkimBusy(true);
                          setError(null);
                          try {
                            await fetch(`/api/v1/domains/${selectedDomain.id}/dkim/generate`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ algorithm }),
                            });
                            setNotice(`Generated ${algorithm.toUpperCase()} DKIM key.`);
                            await loadDomainDetails(selectedDomain.id);
                          } finally {
                            setDkimBusy(false);
                          }
                        }}
                        className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
                      >
                        Generate Key
                      </button>
                      <button
                        type="button"
                        disabled={dkimBusy}
                        onClick={async () => {
                          setDkimBusy(true);
                          setError(null);
                          try {
                            await fetch(`/api/v1/domains/${selectedDomain.id}/dkim/rotate`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ algorithm }),
                            });
                            setNotice("Rotated DKIM selector.");
                            await loadDomainDetails(selectedDomain.id);
                          } finally {
                            setDkimBusy(false);
                          }
                        }}
                        className="border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                      >
                        Rotate Selector
                      </button>
                    </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                  </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

                  {dkimKeys.length === 0 ? (
                    <div className="rounded-[8px] border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-white/10">
                      No DKIM keys generated yet. Click <strong>Generate Key</strong> above.
                    </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                  ) : (
                    <ul className="space-y-2.5">
                      {dkimKeys.map((k) => (
                        <li
                          key={k.id}
                          className="rounded-[8px] border border-slate-200 p-4 text-xs dark:border-white/10"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-white">
                              <span>
                                Selector:{" "}
                                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-white/10">
                                  {k.selector}._domainkey
                                </code>
                              </span>
                              <span className="rounded bg-cyan-50 px-2 py-0.5 text-[10px] font-bold uppercase text-[#06122E] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                                {k.algorithm}
                              </span>
                            </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${k.is_active
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                    : "bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400"
                                  }`}
                              >
                                {k.is_active ? "Active" : "Retired"}
                              </span>
                              <button
                                type="button"
                                data-icon-btn
                                onClick={() => copyText(`dkim-${k.id}`, k.dns_txt_value)}
                                className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                              >
                                {copiedKey === `dkim-${k.id}` ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-500" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    Copy TXT
                                  </>
                                )}
                              </button>
                            </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                          </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                          <p className="mt-2 break-all rounded-[6px] bg-slate-50 p-2.5 font-mono text-[11px] text-slate-600 dark:bg-[#06131c] dark:text-slate-300">
                            {k.dns_txt_value}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              )}

              {/* Tab 3: Live Diagnostics */}
              {activeTab === "diagnostics" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-slate-200 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-[#06131c]/60">
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      Run a live DNS lookup for MX, SPF, DKIM, DMARC, A/AAAA, and PTR records.
                    </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                    <button
                      type="button"
                      disabled={checkingDns}
                      onClick={async () => {
                        setCheckingDns(true);
                        setError(null);
                        try {
                          const res = await fetch(
                            `/api/v1/domains/${selectedDomain.id}/dns-check`,
                            { method: "POST" }
                          );
                          const data = await res.json();
                          if (data.success) {
                            setChecks(data.data.checks);
                            await loadDomains();
                          } else {
                            setError(data.error?.message ?? "DNS check failed.");
                          }
                        } finally {
                          setCheckingDns(false);
                        }
                      }}
                      className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${checkingDns ? "animate-spin" : ""}`} />
                      {checkingDns ? "Checking DNS..." : "Run Live DNS Check"}
                    </button>
                  </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

                  {checks && (
                    <ul className="space-y-2">
                      {checks.map((c, idx) => {
                        const StatusIcon =
                          c.status === "passed"
                            ? CheckCircle2
                            : c.status === "warning"
                              ? AlertTriangle
                              : XCircle;
                        const iconColor =
                          c.status === "passed"
                            ? "text-emerald-500"
                            : c.status === "warning"
                              ? "text-amber-500"
                              : "text-rose-500";
                        return (
                          <li
                            key={`${c.type}-${idx}`}
                            className="flex items-start justify-between gap-3 rounded-[8px] border border-slate-200 px-4 py-3 text-xs dark:border-white/10"
                          >
                            <div className="flex items-start gap-2.5">
                              <StatusIcon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
                              <div>
                                <span className="font-bold text-slate-800 dark:text-white">
                                  {c.type}
                                </span>
                                <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                                  {c.message}
                                </p>
                              </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                            </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
                            <span
                              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${c.status === "passed"
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                  : c.status === "warning"
                                    ? "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                                    : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                                }`}
                            >
                              {c.status}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

              {editingDomain && editingDomain.id === selectedDomain.id && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/domains/${selectedDomain.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        domain: editingDomain.domain,
                        daily_send_limit: Number(editingDomain.daily_send_limit),
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNotice(`Updated domain to ${res.data.domain.domain}.`);
                      setEditingDomain(null);
                      await loadDomains();
                      await loadDomainDetails(selectedDomain.id);
                    } else {
                      setError(res?.error?.message ?? "Failed to update domain.");
                    }
                  }}
                  className="grid gap-3 rounded-[8px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 sm:grid-cols-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10"
                >
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Domain Name
                    </label>
                    <input
                      required
                      value={editingDomain.domain}
                      onChange={(e) =>
                        setEditingDomain({ ...editingDomain, domain: e.target.value })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Daily Send Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={editingDomain.daily_send_limit}
                      onChange={(e) =>
                        setEditingDomain({
                          ...editingDomain,
                          daily_send_limit: Number(e.target.value),
                        })
                      }
                      className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      className="flex-1 bg-[#06122E] px-3 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDomain(null)}
                      className="border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
