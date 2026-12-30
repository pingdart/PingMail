"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  CloudDownload,
  Download,
  KeyRound,
  Mail,
  Server,
  Shield,
  Upload,
  User,
} from "lucide-react";

interface MigrationProvider {
  key: string;
  name: string;
  host: string;
  port: number;
  tls: boolean;
  note: string;
}

export function WorkspaceSettingsApp({
  mailboxEmail,
  onBackToMail,
}: {
  mailboxEmail: string;
  onBackToMail?: () => void;
}) {
  const [tab, setTab] = useState<"profile" | "backup" | "migrate" | "security">("profile");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [prefs, setPrefs] = useState({
    signature_html: "",
    default_reply_mode: "reply" as "reply" | "reply_all",
    block_remote_images: true,
    theme: "system" as "system" | "light" | "dark",
  });

  const [providers, setProviders] = useState<MigrationProvider[]>([]);
  const [sessions, setSessions] = useState<{ id: string; created_at: string; expires_at: string }[]>([]);

  const [selectedProvider, setSelectedProvider] = useState("godaddy");
  const [imapForm, setImapForm] = useState({
    host: "imap.secureserver.net",
    port: 993,
    tls: true,
    username: "",
    password: "",
  });
  const [migrating, setMigrating] = useState(false);

  const load = useCallback(async () => {
    const [prefRes, migRes] = await Promise.all([
      fetch("/api/v1/mail/settings").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/mail/migrate").then((r) => r.json()).catch(() => null),
    ]);
    if (prefRes?.success) {
      setPrefs({
        signature_html: prefRes.data.preferences.signature_html ?? "",
        default_reply_mode: prefRes.data.preferences.default_reply_mode ?? "reply",
        block_remote_images: prefRes.data.preferences.block_remote_images !== false,
        theme: prefRes.data.preferences.theme ?? "system",
      });
    }
    if (migRes?.success) {
      setProviders(migRes.data.providers);
      setSessions(migRes.data.sessions);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleProviderChange = (key: string) => {
    setSelectedProvider(key);
    const p = providers.find((item) => item.key === key);
    if (p) {
      setImapForm((prev) => ({
        ...prev,
        host: p.host,
        port: p.port,
        tls: p.tls,
      }));
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Preferences, Backup &amp; Mail Migration
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage signatures, mailbox backup/restore, and import emails from GoDaddy, Google, Outlook, Zoho, or any IMAP provider.
          </p>
        </div>
        {onBackToMail && (
          <button
            type="button"
            onClick={onBackToMail}
            className="border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
          >
            Back to Mail
          </button>
        )}
      </div>

      {status && (
        <div className="flex items-center gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {status}
        </div>
      )}
      {error && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="flex w-fit flex-wrap gap-1 rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
        {(
          [
            ["profile", "Signature & Reading", User],
            ["backup", "Backup & Restore", Download],
            ["migrate", "Mail Migration", CloudDownload],
            ["security", "Sessions & Privacy", Shield],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setTab(k);
              setError(null);
              setStatus(null);
            }}
            className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold transition ${
              tab === k
                ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            const res = await fetch("/api/v1/mail/settings", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(prefs),
            }).then((r) => r.json());
            if (res?.success) setStatus("Preferences saved.");
            else setError(res?.error?.message ?? "Failed to save preferences.");
          }}
          className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
        >
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-200">
              Email Signature ({mailboxEmail})
            </label>
            <textarea
              rows={5}
              value={prefs.signature_html}
              onChange={(e) => setPrefs({ ...prefs, signature_html: e.target.value })}
              placeholder="Best regards,&#10;Your Name · Company"
              className="w-full rounded-[8px] border border-slate-200 bg-slate-50 p-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-200">
                Default Reply Mode
              </label>
              <select
                value={prefs.default_reply_mode}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    default_reply_mode: e.target.value as "reply" | "reply_all",
                  })
                }
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              >
                <option value="reply">Reply to sender</option>
                <option value="reply_all">Reply All</option>
              </select>
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-[8px] border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold dark:border-white/10 dark:bg-[#06131c]">
              <span>Block remote tracking images by default</span>
              <input
                type="checkbox"
                checked={prefs.block_remote_images}
                onChange={(e) =>
                  setPrefs({ ...prefs, block_remote_images: e.target.checked })
                }
                className="h-4 w-4 accent-[#0891b2]"
              />
            </label>
          </div>

          <button
            type="submit"
            className="bg-[#06122E] px-5 py-2.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e]"
          >
            Save Preferences
          </button>
        </form>
      )}

      {tab === "backup" && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Download className="h-4 w-4 text-[#0891b2]" /> Export Mailbox Backup
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Download your folders, emails, contacts, and preferences as a portable JSON backup or standard `.mbox` archive.
            </p>
            <div className="flex flex-wrap gap-3">
              <a
                href="/api/v1/mail/backup?format=json"
                className="flex items-center gap-1.5 rounded-full bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
              >
                <Download className="h-3.5 w-3.5" /> Download JSON Backup
              </a>
              <a
                href="/api/v1/mail/backup?format=mbox"
                className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" /> Download .mbox
              </a>
            </div>
          </div>

          <div className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Upload className="h-4 w-4 text-[#0891b2]" /> Restore Mailbox Backup
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload a previously exported `.json` PingMail backup file. Existing messages are preserved without duplicates.
            </p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#0891b2] px-4 py-2 text-xs font-semibold text-white hover:opacity-95">
              <Upload className="h-3.5 w-3.5" /> Choose .json Backup &amp; Restore
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setError(null);
                  setStatus(null);
                  const fd = new FormData();
                  fd.append("file", file);
                  const res = await fetch("/api/v1/mail/backup", {
                    method: "POST",
                    body: fd,
                  }).then((r) => r.json());
                  if (res?.success) {
                    setStatus(
                      `Restored ${res.data.restored} messages (${res.data.skipped} duplicates skipped).`
                    );
                  } else {
                    setError(res?.error?.message ?? "Restore failed.");
                  }
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      )}

      {tab === "migrate" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs lg:col-span-7 dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Server className="h-4 w-4 text-[#0891b2]" /> Live IMAP Migration (GoDaddy, Google, Outlook, Zoho, Custom)
            </h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {providers.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  data-card-btn
                  onClick={() => handleProviderChange(p.key)}
                  className={`!rounded-[6px] border px-3 py-2 text-left text-xs font-semibold transition ${
                    selectedProvider === p.key
                      ? "border-[#0891b2] bg-cyan-50/70 text-[#06122E] dark:border-[#67F5FF] dark:bg-cyan-500/15 dark:text-white"
                      : "border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setStatus(null);
                setMigrating(true);
                try {
                  const res = await fetch("/api/v1/mail/migrate", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(imapForm),
                  }).then((r) => r.json());
                  if (res?.success) {
                    setStatus(
                      `Connected to ${imapForm.host}! Found ${res.data.inbox_messages_found ?? 0} messages in INBOX (${res.data.banner}).`
                    );
                  } else {
                    setError(res?.error?.message ?? "IMAP migration failed.");
                  }
                } finally {
                  setMigrating(false);
                }
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-3 gap-2">
                <input
                  required
                  placeholder="IMAP Host (e.g. imap.gmail.com)"
                  value={imapForm.host}
                  onChange={(e) => setImapForm({ ...imapForm, host: e.target.value })}
                  className="col-span-2 border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <input
                  type="number"
                  required
                  value={imapForm.port}
                  onChange={(e) => setImapForm({ ...imapForm, port: Number(e.target.value) })}
                  className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="email"
                  required
                  placeholder="Source Email (e.g. you@gmail.com)"
                  value={imapForm.username}
                  onChange={(e) => setImapForm({ ...imapForm, username: e.target.value })}
                  className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
                <input
                  type="password"
                  required
                  placeholder="Password / App Password"
                  value={imapForm.password}
                  onChange={(e) => setImapForm({ ...imapForm, password: e.target.value })}
                  className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={migrating}
                className="flex items-center gap-2 bg-[#06122E] px-5 py-2.5 text-xs font-semibold text-[#67F5FF] disabled:opacity-50"
              >
                {migrating ? "Connecting to IMAP..." : "Test & Connect IMAP"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>

          <div className="space-y-4 rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs lg:col-span-5 dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Mail className="h-4 w-4 text-[#0891b2]" /> Import .eml / .mbox File
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Exported mail from Google Takeout, GoDaddy, Outlook, Apple Mail, or Thunderbird? Upload `.mbox` or `.eml` files directly into your INBOX.
            </p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#0891b2] px-4 py-2 text-xs font-semibold text-white">
              <Upload className="h-3.5 w-3.5" /> Upload .mbox / .eml
              <input
                type="file"
                accept=".eml,.mbox,message/rfc822,application/mbox"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setError(null);
                  setStatus(null);
                  const fd = new FormData();
                  fd.append("file", file);
                  const res = await fetch("/api/v1/mail/migrate", {
                    method: "POST",
                    body: fd,
                  }).then((r) => r.json());
                  if (res?.success) {
                    setStatus(
                      `Imported ${res.data.imported} emails into INBOX (${res.data.skipped} duplicates skipped).`
                    );
                  } else {
                    setError(res?.error?.message ?? "Import failed.");
                  }
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      )}

      {tab === "security" && (
        <div className="rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <KeyRound className="h-4 w-4 text-[#0891b2]" /> Active Mailbox Sessions ({sessions.length})
          </h2>
          <div className="divide-y divide-slate-100 text-xs dark:divide-white/10">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between py-2.5">
                <span className="font-mono text-slate-700 dark:text-slate-200">
                  {s.id.slice(0, 12)}...
                </span>
                <span className="text-slate-500">Expires: {s.expires_at}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
