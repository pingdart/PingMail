"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  Download,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { formatLocalDateTime } from "@/lib/date-utils";

interface ContactItem {
  id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  job_title: string;
  notes: string;
  is_shared: boolean;
  is_owner: boolean;
  group_ids: string[];
}

interface DirectoryUser {
  id: string;
  name: string;
  email: string;
}

interface ContactGroup {
  id: string;
  name: string;
  contact_ids: string[];
}

export function WorkspaceContactsApp({
  onComposeTo,
}: {
  onComposeTo?: (email: string) => void;
} = {}) {
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [groups, setGroups] = useState<ContactGroup[]>([]);
  const [tab, setTab] = useState<"personal" | "directory" | "import">("personal");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<string>("all");
  const [status, setStatus] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    company: "",
    job_title: "",
    is_shared: false,
  });
  const [newGroupName, setNewGroupName] = useState("");
  const [importFormat, setImportFormat] = useState<"csv" | "vcard">("csv");
  const [importText, setImportText] = useState("");

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const resp = await fetch(
        `/api/v1/workspace/contacts?q=${encodeURIComponent(query)}`
      );
      const res = await resp.json().catch(() => null);
      if (resp.ok && res?.success) {
        setContacts(res.data.contacts);
        setDirectory(res.data.directory);
        setGroups(res.data.groups);
      } else {
        setLoadError(
          res?.error?.message ?? `Failed to load contacts (HTTP ${resp.status}).`
        );
      }
    } catch {
      setLoadError("Network error while loading contacts.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  const filteredContacts =
    selectedGroup === "all"
      ? contacts
      : contacts.filter((c) => c.group_ids.includes(selectedGroup));

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Contacts & Company Directory
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Personal address book, shared organization directory, groups, and CSV/vCard import & export.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/v1/workspace/contacts/export?format=csv"
            className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
          <a
            href="/api/v1/workspace/contacts/export?format=vcard"
            className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" /> Export vCard
          </a>
        </div>
      </div>

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
          {(
            [
              ["personal", "Contacts", Users],
              ["directory", "Company Directory", Building2],
              ["import", "Import CSV / vCard", Upload],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold transition ${
                tab === key
                  ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search contacts or directory..."
            className="w-full border border-slate-200 bg-white pl-10 pr-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
          />
        </div>
      </div>

      {tab === "personal" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setStatus(null);
                const res = await fetch("/api/v1/workspace/contacts", {
                  method: editingId ? "PATCH" : "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(editingId ? { id: editingId, ...form } : form),
                }).then((r) => r.json());
                if (res?.success) {
                  setForm({
                    name: "",
                    email: "",
                    phone: "",
                    company: "",
                    job_title: "",
                    is_shared: false,
                  });
                  setEditingId(null);
                  setStatus(editingId ? "Contact updated." : "Contact added.");
                  await load();
                } else {
                  setStatus(res?.error?.message ?? "Failed to save contact.");
                }
              }}
              className="space-y-3 rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
            >
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <UserPlus className="h-4 w-4 text-[#0891b2]" />
                  {editingId ? "Edit Contact" : "Add Contact"}
                </h2>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setForm({
                        name: "",
                        email: "",
                        phone: "",
                        company: "",
                        job_title: "",
                        is_shared: false,
                      });
                    }}
                    className="flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800"
                  >
                    <X className="h-3.5 w-3.5" /> Cancel
                  </button>
                )}
              </div>
              <input
                required
                placeholder="Full Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <input
                type="email"
                required
                placeholder="Email Address"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <input
                placeholder="Phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="Company"
                  value={form.company}
                  onChange={(e) => setForm({ ...form, company: e.target.value })}
                  className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <input
                  placeholder="Job Title"
                  value={form.job_title}
                  onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                  className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.is_shared}
                  onChange={(e) => setForm({ ...form, is_shared: e.target.checked })}
                  className="h-4 w-4 accent-[#0891b2]"
                />
                Share with organization
              </label>
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
              >
                <Plus className="h-4 w-4" /> {editingId ? "Update Contact" : "Save Contact"}
              </button>
            </form>

            <div className="space-y-3 rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Contact Groups
              </h2>
              <div className="flex gap-2">
                <input
                  placeholder="New group name"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  className="flex-1 border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newGroupName.trim()) return;
                    const res = await fetch("/api/v1/workspace/contacts", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "create_group", name: newGroupName }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setNewGroupName("");
                      await load();
                    }
                  }}
                  className="bg-[#0891b2] px-3.5 text-xs font-semibold text-white"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedGroup("all")}
                  className={`px-3 py-1 text-xs font-semibold ${
                    selectedGroup === "all"
                      ? "bg-[#06122E] text-[#67F5FF]"
                      : "bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200"
                  }`}
                >
                  All ({contacts.length})
                </button>
                {groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGroup(g.id)}
                    className={`px-3 py-1 text-xs font-semibold ${
                      selectedGroup === g.id
                        ? "bg-[#06122E] text-[#67F5FF]"
                        : "bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200"
                    }`}
                  >
                    {g.name} ({g.contact_ids.length})
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-8 dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
              Saved Contacts ({loading && contacts.length === 0 ? "…" : filteredContacts.length})
            </h2>
            {loading && contacts.length === 0 ? (
              <div className="space-y-2.5" aria-label="Loading contacts">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={`contact-skeleton-${idx}`}
                    className="flex items-center gap-3.5 rounded-[8px] border border-slate-200 bg-slate-50/50 p-3.5 dark:border-white/10 dark:bg-[#06131c]"
                  >
                    <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-slate-200 dark:bg-slate-700" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
                      <div className="h-3 w-48 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                    </div>
                  </div>
                ))}
              </div>
            ) : loadError && contacts.length === 0 ? (
              <div className="rounded-[8px] border border-rose-200 bg-rose-50/70 p-6 text-center dark:border-rose-500/30 dark:bg-rose-500/10">
                <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {loadError}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true);
                    load();
                  }}
                  className="mt-3 rounded-[6px] border border-rose-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-[#06131c] dark:text-rose-300"
                >
                  Retry
                </button>
              </div>
            ) : filteredContacts.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                No contacts found.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredContacts.map((c) => {
                  const initials = c.name
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase() ?? "")
                    .join("") || c.email.slice(0, 2).toUpperCase();
                  return (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-slate-200 bg-slate-50/50 p-3.5 transition hover:border-[#0891b2]/60 hover:bg-white dark:border-white/10 dark:bg-[#06131c] dark:hover:border-[#67F5FF]/50"
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#06122E] text-xs font-bold text-[#67F5FF]">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {c.name}
                            </span>
                            {c.is_shared && (
                              <span className="rounded-full bg-cyan-50 px-2.5 py-0.5 text-[10px] font-bold text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                                Shared
                              </span>
                            )}
                            {(c.company || c.job_title) && (
                              <span className="rounded-full bg-slate-200/80 px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-white/10 dark:text-slate-200">
                                {[c.company, c.job_title].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                            <span className="inline-flex items-center gap-1">
                              <Mail className="h-3.5 w-3.5 text-[#0891b2]" />
                              {c.email}
                            </span>
                            {c.phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="h-3.5 w-3.5 text-emerald-600" />
                                {c.phone}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {onComposeTo && (
                          <button
                            type="button"
                            onClick={() => onComposeTo(c.email)}
                            className="flex items-center gap-1.5 bg-[#06122E] px-3 py-1.5 text-xs font-semibold text-[#67F5FF] transition hover:bg-[#0c214e]"
                          >
                            <Mail className="h-3.5 w-3.5" /> Email
                          </button>
                        )}
                        {c.is_owner && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(c.id);
                                setForm({
                                  name: c.name,
                                  email: c.email,
                                  phone: c.phone,
                                  company: c.company,
                                  job_title: c.job_title,
                                  is_shared: c.is_shared,
                                });
                              }}
                              className="flex items-center gap-1.5 border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await fetch(
                                  `/api/v1/workspace/contacts?id=${encodeURIComponent(c.id)}`,
                                  { method: "DELETE" }
                                );
                                await load();
                              }}
                              className="flex items-center gap-1 border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Delete
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "directory" && (
        <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
          <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
            Organization Directory ({directory.length})
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {directory.map((d) => (
              <div
                key={d.id}
                className="flex items-center gap-3 rounded-[8px] border border-slate-200 p-3 dark:border-white/10"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#06122E] text-xs font-bold text-[#67F5FF]">
                  {d.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {d.name}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {d.email}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "import" && (
        <div className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={importFormat}
              onChange={(e) => setImportFormat(e.target.value as "csv" | "vcard")}
              className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            >
              <option value="csv">CSV (Name,Email,Phone,Company)</option>
              <option value="vcard">vCard (.vcf)</option>
            </select>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200">
              <Upload className="h-3.5 w-3.5" />
              Choose File (.csv / .vcf)
              <input
                type="file"
                accept=".csv,.vcf,text/csv,text/vcard"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.name.toLowerCase().endsWith(".vcf")) {
                    setImportFormat("vcard");
                  } else {
                    setImportFormat("csv");
                  }
                  setImportText(await file.text());
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                if (importFormat === "vcard") {
                  setImportText(
                    `BEGIN:VCARD\nVERSION:3.0\nFN:Aarav Sharma\nEMAIL:aarav@pingdart.com\nTEL:+91-9876543210\nORG:PingDart\nTITLE:Product Lead\nEND:VCARD\nBEGIN:VCARD\nVERSION:3.0\nFN:Priya Nair\nEMAIL:priya@tech2day.io\nTEL:+91-9811223344\nORG:Tech2Day\nTITLE:Engineering Manager\nEND:VCARD`
                  );
                } else {
                  setImportText(
                    `Name,Email,Phone,Company,Job Title,Notes\nAarav Sharma,aarav@pingdart.com,+91-9876543210,PingDart,Product Lead,Key product contact\nPriya Nair,priya@tech2day.io,+91-9811223344,Tech2Day,Engineering Manager,Backend & infrastructure\nVikram Patel,vikram@acmecloud.com,+1-555-0148,Acme Cloud,Solutions Architect,Enterprise partner`
                  );
                }
              }}
              className="border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
            >
              Load Demo Sample
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await fetch("/api/v1/workspace/contacts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "import",
                    format: importFormat,
                    content: importText,
                  }),
                }).then((r) => r.json());
                if (res?.success) {
                  setStatus(
                    `Imported ${res.data.imported} contacts (${res.data.skipped} duplicates skipped).`
                  );
                  setImportText("");
                  await load();
                } else {
                  setStatus(res?.error?.message ?? "Import failed.");
                }
              }}
              className="bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF]"
            >
              Run Import
            </button>
          </div>
          <textarea
            rows={8}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={
              importFormat === "csv"
                ? "Name,Email,Phone,Company\nJane Doe,jane@example.com,+15550199,Acme Corp"
                : "BEGIN:VCARD\nVERSION:3.0\nFN:Jane Doe\nEMAIL:jane@example.com\nEND:VCARD"
            }
            className="w-full rounded-[8px] border border-slate-200 bg-slate-50 p-3 font-mono text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
        </div>
      )}
    </div>
  );
}
