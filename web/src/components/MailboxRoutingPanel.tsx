"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, AtSign, Bot, KeyRound, Plus, Trash2 } from "lucide-react";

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

export function MailboxRoutingPanel() {
  const [mailboxes, setMailboxes] = useState<MailboxItem[]>([]);
  const [domains, setDomains] = useState<{ id: string; domain: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [createForm, setCreateForm] = useState({
    domain_id: "",
    email: "",
    display_name: "",
    password: "",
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
  const [tab, setTab] = useState<"aliases" | "forwarding" | "autoresponder" | "security">("aliases");

  const loadList = useCallback(async () => {
    const [mbRes, domRes] = await Promise.all([
      fetch(`/api/v1/mailboxes?search=${encodeURIComponent(search)}`)
        .then((r) => r.json())
        .catch(() => null),
      fetch("/api/v1/domains").then((r) => r.json()).catch(() => null),
    ]);
    if (mbRes?.success) {
      setMailboxes(mbRes.data.mailboxes);
      if (!selectedId && mbRes.data.mailboxes.length > 0) {
        setSelectedId(mbRes.data.mailboxes[0].id);
      }
    }
    if (domRes?.success) {
      setDomains(domRes.data.domains);
      if (!createForm.domain_id && domRes.data.domains.length > 0) {
        setCreateForm((prev) => ({ ...prev, domain_id: domRes.data.domains[0].id }));
      }
    }
  }, [search, selectedId, createForm.domain_id]);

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

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Mailbox Directory, Aliases, Forwarding & Autoresponders
        </h2>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search mailboxes..."
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      {/* Create Mailbox Bar */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          const res = await fetch("/api/v1/mailboxes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(createForm),
          });
          const data = await res.json();
          if (data.success) {
            setCreateForm((prev) => ({ ...prev, email: "", display_name: "", password: "" }));
            setSelectedId(data.data.mailbox.id);
            await loadList();
          } else {
            setError(data.error?.message ?? "Failed to create mailbox.");
          }
        }}
        className="grid gap-2 rounded-[8px] border border-slate-200 bg-white p-3 shadow-xs sm:grid-cols-5 dark:border-white/10 dark:bg-[#0b1d29]"
      >
        <select
          value={createForm.domain_id}
          onChange={(e) => setCreateForm({ ...createForm, domain_id: e.target.value })}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        >
          {domains.map((d) => (
            <option key={d.id} value={d.id}>
              @{d.domain}
            </option>
          ))}
        </select>
        <input
          type="text"
          required
          value={createForm.email}
          onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
          placeholder="Local part (e.g. alice)"
          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="text"
          required
          value={createForm.display_name}
          onChange={(e) => setCreateForm({ ...createForm, display_name: e.target.value })}
          placeholder="Display Name"
          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="password"
          required
          minLength={10}
          value={createForm.password}
          onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
          placeholder="Password (min 10)"
          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <button
          type="submit"
          className="flex items-center justify-center gap-1 rounded-xl bg-[#06122E] px-3 py-1.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
        >
          <Plus className="h-3.5 w-3.5" /> Create Mailbox
        </button>
      </form>

      {error && <p className="text-xs text-rose-500">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
          {mailboxes.length === 0 ? (
            <p className="p-4 text-center text-xs text-slate-500">No mailboxes found.</p>
          ) : (
            <ul className="space-y-1">
              {mailboxes.map((m) => (
                <li key={m.id}>
                  <button
                    onClick={() => setSelectedId(m.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs ${
                      selectedId === m.id
                        ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800"
                    }`}
                  >
                    <span className="truncate">{m.email}</span>
                    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase dark:bg-slate-800">
                      {m.status}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          {!selected ? (
            <div className="flex h-36 items-center justify-center text-xs text-slate-400">
              Select a mailbox to configure aliases, forwarding, autoresponder, or password
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold">{selected.email}</h3>
                  <p className="text-xs text-slate-500">{selected.display_name}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      const endpoint = selected.status === "active" ? "suspend" : "activate";
                      await fetch(`/api/v1/mailboxes/${selected.id}/${endpoint}`, { method: "POST" });
                      await loadList();
                    }}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700"
                  >
                    {selected.status === "active" ? "Suspend" : "Activate"}
                  </button>
                  <button
                    onClick={async () => {
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}`, { method: "DELETE" });
                      const data = await res.json();
                      if (data.success) {
                        setSelectedId(null);
                        await loadList();
                      } else {
                        setError(data.error?.message ?? "Delete failed.");
                      }
                    }}
                    className="rounded-lg border border-rose-200 px-2 py-1 text-xs text-rose-600 dark:border-rose-900"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["aliases", "Aliases", AtSign],
                    ["forwarding", "Forwarding", ArrowRightLeft],
                    ["autoresponder", "Autoresponder", Bot],
                    ["security", "Password Reset", KeyRound],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    onClick={() => setTab(key)}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                      tab === key
                        ? "bg-indigo-600 text-white"
                        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {tab === "aliases" && (
                <div className="space-y-3">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setError(null);
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}/aliases`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ source_email: newAlias }),
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNewAlias("");
                        await loadDetails(selected.id);
                      } else {
                        setError(data.error?.message ?? "Failed to add alias.");
                      }
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      required
                      value={newAlias}
                      onChange={(e) => setNewAlias(e.target.value)}
                      placeholder="Alias local part (e.g. sales)"
                      className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                    <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white">
                      Add Alias
                    </button>
                  </form>
                  <ul className="space-y-1 text-xs">
                    {aliases.map((a) => (
                      <li key={a.id} className="flex items-center justify-between rounded border border-slate-100 px-3 py-1.5 dark:border-slate-800">
                        <span>{a.source_email}</span>
                        <button
                          onClick={async () => {
                            await fetch(`/api/v1/mailboxes/${selected.id}/aliases?alias_id=${a.id}`, {
                              method: "DELETE",
                            });
                            await loadDetails(selected.id);
                          }}
                          className="text-rose-500"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {tab === "forwarding" && (
                <div className="space-y-3">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setError(null);
                      const res = await fetch(`/api/v1/mailboxes/${selected.id}/forwarding`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(newForward),
                      });
                      const data = await res.json();
                      if (data.success) {
                        setNewForward({ forward_to: "", keep_copy: true });
                        await loadDetails(selected.id);
                      } else {
                        setError(data.error?.message ?? "Failed to add forwarding rule.");
                      }
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="email"
                      required
                      value={newForward.forward_to}
                      onChange={(e) => setNewForward({ ...newForward, forward_to: e.target.value })}
                      placeholder="Forward to email"
                      className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                    <label className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={newForward.keep_copy}
                        onChange={(e) => setNewForward({ ...newForward, keep_copy: e.target.checked })}
                      />
                      Keep copy
                    </label>
                    <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white">
                      Add Rule
                    </button>
                  </form>
                  <ul className="space-y-1 text-xs">
                    {rules.map((r) => (
                      <li key={r.id} className="flex items-center justify-between rounded border border-slate-100 px-3 py-1.5 dark:border-slate-800">
                        <span>
                          {r.forward_to} ({r.keep_copy ? "keep copy" : "no local copy"})
                        </span>
                        <button
                          onClick={async () => {
                            await fetch(`/api/v1/mailboxes/${selected.id}/forwarding?rule_id=${r.id}`, {
                              method: "DELETE",
                            });
                            await loadDetails(selected.id);
                          }}
                          className="text-rose-500"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {tab === "autoresponder" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await fetch(`/api/v1/mailboxes/${selected.id}/autoresponder`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(autoresponder),
                    });
                    setError("Autoresponder saved.");
                  }}
                  className="space-y-2 text-xs"
                >
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={autoresponder.is_enabled}
                      onChange={(e) =>
                        setAutoresponder({ ...autoresponder, is_enabled: e.target.checked })
                      }
                    />
                    Enable Autoresponder
                  </label>
                  <input
                    type="text"
                    value={autoresponder.subject}
                    onChange={(e) => setAutoresponder({ ...autoresponder, subject: e.target.value })}
                    placeholder="Auto-reply Subject"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <textarea
                    rows={3}
                    value={autoresponder.body}
                    onChange={(e) => setAutoresponder({ ...autoresponder, body: e.target.value })}
                    placeholder="Auto-reply message body"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-white">
                    Save Autoresponder
                  </button>
                </form>
              )}

              {tab === "security" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    const res = await fetch(`/api/v1/mailboxes/${selected.id}/reset-password`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ password: resetPw }),
                    });
                    const data = await res.json();
                    if (data.success) {
                      setResetPw("");
                      setError("Password reset and active sessions invalidated.");
                    } else {
                      setError(data.error?.message ?? "Password reset failed.");
                    }
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={resetPw}
                    onChange={(e) => setResetPw(e.target.value)}
                    placeholder="New password (min 10 chars)"
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white">
                    Reset Password
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
