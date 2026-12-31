"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowRightLeft,
  AtSign,
  Bot,
  KeyRound,
  Mail,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";

interface MailboxItem {
  id: string;
  domain_id: string;
  email: string;
  display_name: string;
  quota_mb: number;
  status: "active" | "suspended";
}

interface AliasItem {
  id: string;
  source_email: string;
}

interface ForwardingItem {
  id: string;
  forward_to: string;
  keep_copy: boolean;
}

function MailboxStatusPill({ status }: { status: MailboxItem["status"] }) {
  const isActive = status === "active";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
        isActive
          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${isActive ? "bg-emerald-500" : "bg-rose-500"}`}
      />
      {isActive ? "Active" : "Suspended"}
    </span>
  );
}

let cachedMailboxes: MailboxItem[] = [];
let cachedMailboxDomains: { id: string; domain: string }[] = [];
let cachedSelectedMailboxId: string | null = null;

export function MailboxRoutingPanel() {
  const [mailboxes, setMailboxes] = useState<MailboxItem[]>(cachedMailboxes);
  const [domains, setDomains] = useState<{ id: string; domain: string }[]>(cachedMailboxDomains);
  const [selectedId, setSelectedId] = useState<string | null>(
    cachedSelectedMailboxId ?? cachedMailboxes[0]?.id ?? null
  );
  const [loading, setLoading] = useState(cachedMailboxes.length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createForm, setCreateForm] = useState({
    domain_id: "",
    email: "",
    display_name: "",
    password: "",
    quota_mb: 5120,
  });

  const [aliases, setAliases] = useState<AliasItem[]>([]);
  const [newAlias, setNewAlias] = useState("");

  const [rules, setRules] = useState<ForwardingItem[]>([]);
  const [newForward, setNewForward] = useState({ forward_to: "", keep_copy: true });

  const [autoresponder, setAutoresponder] = useState({
    is_enabled: false,
    subject: "",
    body: "",
  });

  const [resetPw, setResetPw] = useState("");
  const [editForm, setEditForm] = useState({
    display_name: "",
    quota_mb: 5120,
    status: "active" as "active" | "suspended",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [tab, setTab] = useState<"edit" | "aliases" | "forwarding" | "autoresponder" | "security">("edit");

  const loadList = useCallback(async () => {
    setLoadError(null);
    try {
      const [mbResp, domResp] = await Promise.all([
        fetch(`/api/v1/mailboxes?search=${encodeURIComponent(search)}`),
        fetch("/api/v1/domains"),
      ]);
      const [mbRes, domRes] = await Promise.all([
        mbResp.json().catch(() => null),
        domResp.json().catch(() => null),
      ]);
      const errors: string[] = [];
      if (mbResp.ok && mbRes?.success) {
        const list = mbRes.data.mailboxes as MailboxItem[];
        if (!search) cachedMailboxes = list;
        setMailboxes(list);
        if (list.length > 0) {
          setSelectedId((prev) => {
            const next = prev && list.some((m) => m.id === prev) ? prev : list[0].id;
            cachedSelectedMailboxId = next;
            return next;
          });
        }
      } else {
        errors.push(mbRes?.error?.message ?? `Failed to load mailboxes (HTTP ${mbResp.status}).`);
      }
      if (domResp.ok && domRes?.success) {
        const domList = domRes.data.domains as { id: string; domain: string }[];
        cachedMailboxDomains = domList;
        setDomains(domList);
        if (domList.length > 0) {
          setCreateForm((prev) =>
            prev.domain_id ? prev : { ...prev, domain_id: domList[0].id }
          );
        }
      } else {
        errors.push(domRes?.error?.message ?? `Failed to load domains (HTTP ${domResp.status}).`);
      }
      if (errors.length > 0) {
        setLoadError(errors[0]);
      }
    } catch {
      setLoadError("Network error while loading mailboxes and domains.");
    } finally {
      setLoading(false);
    }
  }, [search]);

  const loadDetails = useCallback(async (id: string) => {
    const [aRes, fRes, arRes] = await Promise.all([
      fetch(`/api/v1/mailboxes/${id}/aliases`).then((r) => r.json()).catch(() => null),
      fetch(`/api/v1/mailboxes/${id}/forwarding`).then((r) => r.json()).catch(() => null),
      fetch(`/api/v1/mailboxes/${id}/autoresponder`).then((r) => r.json()).catch(() => null),
    ]);
    if (aRes?.success) setAliases(aRes.data.aliases);
    if (fRes?.success) setRules(fRes.data.rules);
    if (arRes?.success) {
      setAutoresponder({
        is_enabled: Boolean(arRes.data.autoresponder.is_enabled),
        subject: arRes.data.autoresponder.subject ?? "",
        body: arRes.data.autoresponder.body ?? "",
      });
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) loadDetails(selectedId);
  }, [selectedId, loadDetails]);

  const selected = mailboxes.find((m) => m.id === selectedId) ?? null;

  useEffect(() => {
    if (selected) {
      setEditForm({
        display_name: selected.display_name,
        quota_mb: selected.quota_mb,
        status: selected.status,
      });
    }
  }, [selected]);

  return (
    <section className="space-y-5">
      {/* Page Header & Search */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Mailboxes &amp; Routing
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Create email accounts, manage aliases, forwarding rules, autoresponders, and reset passwords.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search mailboxes..."
            className="w-full border border-slate-200 bg-white pl-10 pr-3.5 text-sm text-slate-900 placeholder-slate-400 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
        </div>
      </div>

      {/* Create Mailbox Card */}
      <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Create New Mailbox
        </div>
        {loading && domains.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Loading domains...</p>
        ) : loadError && domains.length === 0 ? (
          <div className="flex items-center justify-between gap-3 rounded-[6px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                loadList();
              }}
              className="shrink-0 rounded border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-rose-50 dark:border-rose-500/40 dark:bg-[#06131c]"
            >
              Retry
            </button>
          </div>
        ) : domains.length === 0 ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Add at least one domain in <strong>Domains &amp; DNS</strong> before creating mailboxes.
          </p>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              setNotice(null);
              setCreating(true);
              try {
                const res = await fetch("/api/v1/mailboxes", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    ...createForm,
                    quota_mb: Number(createForm.quota_mb) || 5120,
                  }),
                });
                const data = await res.json();
                if (data.success) {
                  setCreateForm((prev) => ({
                    ...prev,
                    email: "",
                    display_name: "",
                    password: "",
                    quota_mb: 5120,
                  }));
                  setSelectedId(data.data.mailbox.id);
                  setNotice(`Created mailbox ${data.data.mailbox.email}.`);
                  await loadList();
                } else {
                  setError(data.error?.message ?? "Failed to create mailbox.");
                }
              } finally {
                setCreating(false);
              }
            }}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
          >
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Domain
              </label>
              <select
                value={createForm.domain_id}
                onChange={(e) => setCreateForm({ ...createForm, domain_id: e.target.value })}
                className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              >
                {domains.map((d) => (
                  <option key={d.id} value={d.id}>
                    @{d.domain}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Username
              </label>
              <input
                type="text"
                name="new_mailbox_username"
                autoComplete="off"
                required
                value={createForm.email}
                onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
                placeholder="e.g. alice"
                className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Display Name
              </label>
              <input
                type="text"
                required
                value={createForm.display_name}
                onChange={(e) => setCreateForm({ ...createForm, display_name: e.target.value })}
                placeholder="Alice Smith"
                className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Password (min 10 chars)
              </label>
              <input
                type="password"
                name="new_mailbox_password"
                autoComplete="new-password"
                required
                minLength={10}
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                placeholder="••••••••••"
                className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Quota (MB)
              </label>
              <input
                type="number"
                min={50}
                required
                value={createForm.quota_mb}
                onChange={(e) =>
                  setCreateForm({ ...createForm, quota_mb: Number(e.target.value) })
                }
                placeholder="5120"
                className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={creating}
                className="flex w-full items-center justify-center gap-1.5 bg-[#06122E] px-4 py-2.5 text-xs font-semibold text-[#67F5FF] shadow-xs hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
              >
                <Plus className="h-4 w-4" />
                {creating ? "Creating..." : "Create Mailbox"}
              </button>
            </div>
          </form>
        )}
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
        {/* Left: Mailbox Directory */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-3 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-2.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Mailboxes ({mailboxes.length})
          </div>

          {loading && mailboxes.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-slate-200 p-6 text-center dark:border-white/10">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Loading mailboxes...
              </p>
            </div>
          ) : loadError && mailboxes.length === 0 ? (
            <div className="rounded-[8px] border border-rose-200 bg-rose-50/70 p-4 text-center dark:border-rose-500/30 dark:bg-rose-500/10">
              <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  loadList();
                }}
                className="mt-3 rounded-[6px] border border-rose-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-[#06131c] dark:text-rose-300"
              >
                Retry
              </button>
            </div>
          ) : mailboxes.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-slate-200 p-6 text-center dark:border-white/10">
              <Mail className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
              <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                No mailboxes found
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Create a mailbox above to configure aliases, forwarding, and autoresponders.
              </p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {mailboxes.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    data-card-btn
                    onClick={() => {
                      setSelectedId(m.id);
                      setError(null);
                      setNotice(null);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-[8px] border px-3 py-2.5 text-left transition ${
                      selectedId === m.id
                        ? "border-[#0891b2] bg-cyan-50/70 dark:border-[#67F5FF]/50 dark:bg-cyan-500/10"
                        : "border-transparent hover:bg-slate-50 dark:hover:bg-white/5"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                        {m.email}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {m.display_name} · {m.quota_mb} MB
                      </div>
                    </div>
                    <MailboxStatusPill status={m.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Right: Selected Mailbox Configuration */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          {!selected ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center text-center">
              <Mail className="h-9 w-9 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Select or create a mailbox
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                Choose a mailbox on the left to manage email aliases, forwarding rules, autoresponders, or reset its password.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Mailbox Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-white/10">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#06122E] text-xs font-bold text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]">
                    {selected.display_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-[#06122E] dark:text-white">
                        {selected.email}
                      </h2>
                      <MailboxStatusPill status={selected.status} />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selected.display_name} · Quota: {selected.quota_mb} MB
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const endpoint = selected.status === "active" ? "suspend" : "activate";
                      await fetch(`/api/v1/mailboxes/${selected.id}/${endpoint}`, {
                        method: "POST",
                      });
                      setNotice(
                        `${selected.email} ${selected.status === "active" ? "suspended" : "activated"}.`
                      );
                      await loadList();
                    }}
                    className="border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                  >
                    {selected.status === "active" ? "Suspend" : "Activate"}
                  </button>
                  <button
                    type="button"
                    data-icon-btn
                    title="Delete mailbox"
                    onClick={async () => {
                      setError(null);
                      setNotice(null);
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}`, {
                        method: "DELETE",
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNotice(`Deleted ${selected.email}.`);
                        setSelectedId(null);
                        await loadList();
                      } else {
                        setError(data.error?.message ?? "Delete failed.");
                      }
                    }}
                    className="flex h-[42px] w-[42px] items-center justify-center border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-[#06131c] dark:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Segmented Tabs */}
              <div className="inline-flex flex-wrap gap-1 rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
                {(
                  [
                    ["edit", "Edit & Space", SlidersHorizontal],
                    ["aliases", "Aliases", AtSign],
                    ["forwarding", "Forwarding", ArrowRightLeft],
                    ["autoresponder", "Autoresponder", Bot],
                    ["security", "Password Reset", KeyRound],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold transition ${
                      tab === key
                        ? "bg-[#06122E] text-[#67F5FF] shadow-xs dark:bg-[#67F5FF] dark:text-[#06122E]"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {/* Tab 0: Edit Display Name, Quota Space & Status */}
              {tab === "edit" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    setSavingEdit(true);
                    try {
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          display_name: editForm.display_name,
                          quota_mb: Number(editForm.quota_mb) || 5120,
                          status: editForm.status,
                        }),
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNotice(`Updated ${selected.email} (${editForm.quota_mb} MB).`);
                        await loadList();
                      } else {
                        setError(data.error?.message ?? "Failed to update mailbox.");
                      }
                    } finally {
                      setSavingEdit(false);
                    }
                  }}
                  className="space-y-4 text-xs"
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Display Name
                      </label>
                      <input
                        type="text"
                        required
                        value={editForm.display_name}
                        onChange={(e) =>
                          setEditForm({ ...editForm, display_name: e.target.value })
                        }
                        className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Storage Quota (MB)
                      </label>
                      <input
                        type="number"
                        min={50}
                        required
                        value={editForm.quota_mb}
                        onChange={(e) =>
                          setEditForm({ ...editForm, quota_mb: Number(e.target.value) })
                        }
                        className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Account Status
                      </label>
                      <select
                        value={editForm.status}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            status: e.target.value as "active" | "suspended",
                          })
                        }
                        className="w-full border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                      >
                        <option value="active">Active</option>
                        <option value="suspended">Suspended</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Quick space:
                      </span>
                      {[
                        [1024, "1 GB"],
                        [5120, "5 GB"],
                        [10240, "10 GB"],
                        [25600, "25 GB"],
                      ].map(([mb, label]) => (
                        <button
                          key={mb}
                          type="button"
                          onClick={() => setEditForm({ ...editForm, quota_mb: Number(mb) })}
                          className={`border px-2.5 py-1 text-[11px] font-semibold ${
                            editForm.quota_mb === mb
                              ? "border-[#06122E] bg-[#06122E] text-[#67F5FF] dark:border-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      {savingEdit ? "Saving..." : "Save Mailbox Changes"}
                    </button>
                  </div>
                </form>
              )}

              {/* Tab 1: Aliases */}
              {tab === "aliases" && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Aliases deliver mail sent to alternate addresses (such as <code>sales@</code> or <code>support@</code>) directly into <strong>{selected.email}</strong>.
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setError(null);
                      setNotice(null);
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}/aliases`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ source_email: newAlias }),
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNewAlias("");
                        setNotice("Alias added.");
                        await loadDetails(selected.id);
                      } else {
                        setError(data.error?.message ?? "Failed to add alias.");
                      }
                    }}
                    className="flex flex-wrap gap-2"
                  >
                    <input
                      type="text"
                      required
                      value={newAlias}
                      onChange={(e) => setNewAlias(e.target.value)}
                      placeholder="Alias local part (e.g. sales)"
                      className="flex-1 border border-slate-200 bg-white px-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                    <button
                      type="submit"
                      className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      Add Alias
                    </button>
                  </form>
                  {aliases.length === 0 ? (
                    <p className="text-xs text-slate-400">No aliases configured for this mailbox.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {aliases.map((a) => (
                        <li
                          key={a.id}
                          className="flex items-center justify-between rounded-[8px] border border-slate-200 px-3.5 py-2.5 dark:border-white/10"
                        >
                          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                            {a.source_email}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch(`/api/v1/mailboxes/${selected.id}/aliases?alias_id=${a.id}`, {
                                method: "DELETE",
                              });
                              await loadDetails(selected.id);
                            }}
                            className="border border-rose-200 px-3 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-400"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Tab 2: Forwarding */}
              {tab === "forwarding" && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Automatically forward incoming mail to another address, with loop protection and optional local copy retention.
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setError(null);
                      setNotice(null);
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}/forwarding`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(newForward),
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNewForward({ forward_to: "", keep_copy: true });
                        setNotice("Forwarding rule added.");
                        await loadDetails(selected.id);
                      } else {
                        setError(data.error?.message ?? "Failed to add forwarding rule.");
                      }
                    }}
                    className="flex flex-wrap items-center gap-3"
                  >
                    <input
                      type="email"
                      required
                      value={newForward.forward_to}
                      onChange={(e) => setNewForward({ ...newForward, forward_to: e.target.value })}
                      placeholder="Forward to email (e.g. team@other.com)"
                      className="min-w-[220px] flex-1 border border-slate-200 bg-white px-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={newForward.keep_copy}
                        onChange={(e) => setNewForward({ ...newForward, keep_copy: e.target.checked })}
                        className="h-4 w-4 accent-[#0891b2]"
                      />
                      Keep local copy
                    </label>
                    <button
                      type="submit"
                      className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      Add Rule
                    </button>
                  </form>
                  {rules.length === 0 ? (
                    <p className="text-xs text-slate-400">No forwarding rules configured.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {rules.map((r) => (
                        <li
                          key={r.id}
                          className="flex items-center justify-between rounded-[8px] border border-slate-200 px-3.5 py-2.5 dark:border-white/10"
                        >
                          <div>
                            <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                              {r.forward_to}
                            </span>
                            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-white/10 dark:text-slate-300">
                              {r.keep_copy ? "Keep copy" : "Forward only"}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch(
                                `/api/v1/mailboxes/${selected.id}/forwarding?rule_id=${r.id}`,
                                { method: "DELETE" }
                              );
                              await loadDetails(selected.id);
                            }}
                            className="border border-rose-200 px-3 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-400"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Tab 3: Autoresponder */}
              {tab === "autoresponder" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    setNotice(null);
                    const res = await fetch(`/api/v1/mailboxes/${selected.id}/autoresponder`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(autoresponder),
                    });
                    if (res.ok) {
                      setNotice("Autoresponder settings saved.");
                    } else {
                      setError("Failed to save autoresponder.");
                    }
                  }}
                  className="space-y-3 text-xs"
                >
                  <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-800 dark:text-white">
                    <input
                      type="checkbox"
                      checked={autoresponder.is_enabled}
                      onChange={(e) =>
                        setAutoresponder({ ...autoresponder, is_enabled: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#0891b2]"
                    />
                    Enable Autoresponder (Out of Office)
                  </label>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Reply Subject
                    </label>
                    <input
                      type="text"
                      value={autoresponder.subject}
                      onChange={(e) => setAutoresponder({ ...autoresponder, subject: e.target.value })}
                      placeholder="Out of office: Back on Monday"
                      className="w-full border border-slate-200 bg-white px-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Reply Message
                    </label>
                    <textarea
                      rows={3}
                      value={autoresponder.body}
                      onChange={(e) => setAutoresponder({ ...autoresponder, body: e.target.value })}
                      placeholder="Thank you for your email. I am currently away and will respond shortly."
                      className="w-full border border-slate-200 bg-white p-3 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  >
                    Save Autoresponder
                  </button>
                </form>
              )}

              {/* Tab 4: Password Reset */}
              {tab === "security" && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Resetting the mailbox password re-hashes credentials with Argon2id and immediately invalidates active Webmail/SMTP/IMAP/POP3 sessions.
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setError(null);
                      setNotice(null);
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}/reset-password`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ password: resetPw }),
                      });
                      const data = await res.json();
                      if (data.success) {
                        setResetPw("");
                        setNotice("Password reset and active sessions invalidated.");
                      } else {
                        setError(data.error?.message ?? "Password reset failed.");
                      }
                    }}
                    className="flex flex-wrap gap-2"
                  >
                    <input
                      type="password"
                      required
                      minLength={10}
                      value={resetPw}
                      onChange={(e) => setResetPw(e.target.value)}
                      placeholder="New password (min 10 chars)"
                      className="flex-1 border border-slate-200 bg-white px-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                    <button
                      type="submit"
                      className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      Reset Password
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
