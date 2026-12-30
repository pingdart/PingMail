"use client";

import { useEffect, useState } from "react";
import {
  Inbox,
  Send,
  FileText,
  Archive,
  ShieldAlert,
  Trash2,
  Plus,
  Search,
  Server,
  Globe,
  RefreshCw,
  CheckCircle2,
  Mail,
  X,
} from "lucide-react";

type WorkspaceMode = "webmail" | "admin" | "setup";
type FolderKey = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash";

interface SampleMessage {
  id: string;
  folder: FolderKey;
  from: string;
  subject: string;
  snippet: string;
  body: string;
  date: string;
  unread: boolean;
}

const FOLDERS: { key: FolderKey; label: string; icon: typeof Inbox }[] = [
  { key: "inbox", label: "Inbox", icon: Inbox },
  { key: "sent", label: "Sent", icon: Send },
  { key: "drafts", label: "Drafts", icon: FileText },
  { key: "archive", label: "Archive", icon: Archive },
  { key: "spam", label: "Spam", icon: ShieldAlert },
  { key: "trash", label: "Trash", icon: Trash2 },
];

const SAMPLE_MESSAGES: SampleMessage[] = [
  {
    id: "msg-1",
    folder: "inbox",
    from: "postmaster@company.com",
    subject: "Welcome to PingDart Mail",
    snippet: "Your self-hosted mail server and webmail workspace is ready.",
    body: "Your self-hosted PingDart Mail instance is initialized.\n\nNext steps:\n1. Connect your domain and verify MX, SPF, DKIM, and DMARC records.\n2. Create mailboxes for your team.\n3. Verify outbound port 25 or configure a smarthost relay.",
    date: "10:42",
    unread: true,
  },
  {
    id: "msg-2",
    folder: "inbox",
    from: "dns-monitor@pingdart.local",
    subject: "DNS Readiness Check: Pending PTR",
    snippet: "A, MX, SPF, and DMARC passed. Configure PTR at your VPS provider.",
    body: "Domain readiness summary:\n- A Record: Pass\n- MX Record: Pass\n- SPF Record: Pass\n- DKIM Record: Pass (rsa2048)\n- DMARC Record: Pass\n- PTR (Reverse DNS): Pending VPS configuration",
    date: "09:15",
    unread: false,
  },
];

export default function HomePage() {
  const [mode, setMode] = useState<WorkspaceMode>("webmail");
  const [folder, setFolder] = useState<FolderKey>("inbox");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>("msg-1");
  const [composeOpen, setComposeOpen] = useState(false);
  const [health, setHealth] = useState<{
    control_plane: string;
    mail_engine: string;
    version: string;
  } | null>(null);
  const [setupCompleted, setSetupCompleted] = useState<boolean | null>(null);
  const [setupForm, setSetupForm] = useState({
    mail_hostname: "mail.company.com",
    admin_email: "admin@company.com",
    admin_display_name: "Administrator",
    admin_password: "",
  });
  const [setupMsg, setSetupMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/server/health")
      .then((r) => r.json())
      .then((res) => {
        if (res?.success) setHealth(res.data);
      })
      .catch(() => {});
    fetch("/api/v1/setup")
      .then((r) => r.json())
      .then((res) => {
        if (res?.success) setSetupCompleted(Boolean(res.data.setup_completed));
      })
      .catch(() => {});
  }, []);

  const visibleMessages = SAMPLE_MESSAGES.filter(
    (m) =>
      m.folder === folder &&
      (query.trim() === "" ||
        m.subject.toLowerCase().includes(query.toLowerCase()) ||
        m.from.toLowerCase().includes(query.toLowerCase()))
  );

  const selectedMessage =
    visibleMessages.find((m) => m.id === selectedId) ?? visibleMessages[0] ?? null;

  return (
    <div className="flex min-h-screen flex-col">
      {/* Top Bar */}
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Mail className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight">PingDart Mail</span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            v{health?.version ?? "0.1.0"}
          </span>
        </div>

        <div className="hidden max-w-md flex-1 px-6 md:block">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search mail..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(
            [
              ["webmail", "Webmail"],
              ["admin", "Admin"],
              ["setup", "Setup"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                mode === key
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Content */}
      {mode === "webmail" && (
        <div className="grid flex-1 grid-cols-1 md:grid-cols-[220px_320px_1fr]">
          {/* Sidebar */}
          <aside className="border-r border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <button
              onClick={() => setComposeOpen(true)}
              className="mb-4 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" />
              Compose
            </button>
            <ul className="space-y-1">
              {FOLDERS.map(({ key, label, icon: Icon }) => (
                <li key={key}>
                  <button
                    onClick={() => setFolder(key)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                      folder === key
                        ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          {/* Message List */}
          <section className="border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
            <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
              {folder} ({visibleMessages.length})
            </div>
            {visibleMessages.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No messages in {folder}.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleMessages.map((msg) => (
                  <li key={msg.id}>
                    <button
                      onClick={() => setSelectedId(msg.id)}
                      className={`w-full px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-900 ${
                        selectedMessage?.id === msg.id
                          ? "bg-indigo-50/60 dark:bg-slate-900"
                          : ""
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className={msg.unread ? "font-semibold" : "text-slate-600 dark:text-slate-300"}>
                          {msg.from}
                        </span>
                        <span className="text-slate-400">{msg.date}</span>
                      </div>
                      <div className="mt-1 truncate text-sm font-medium">{msg.subject}</div>
                      <div className="mt-0.5 truncate text-xs text-slate-500">{msg.snippet}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Message Preview */}
          <main className="bg-slate-50 p-6 dark:bg-slate-950">
            {selectedMessage ? (
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h1 className="text-lg font-semibold">{selectedMessage.subject}</h1>
                <div className="mt-2 flex items-center justify-between border-b border-slate-100 pb-4 text-xs text-slate-500 dark:border-slate-800">
                  <span>From: {selectedMessage.from}</span>
                  <span>{selectedMessage.date}</span>
                </div>
                <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                  {selectedMessage.body}
                </pre>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                Select a message to read
              </div>
            )}
          </main>
        </div>
      )}

      {mode === "admin" && (
        <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 p-6">
          <h1 className="text-lg font-semibold">Administration Overview</h1>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Server className="h-4 w-4 text-indigo-500" /> Control Plane
              </div>
              <div className="mt-2 text-lg font-semibold capitalize">
                {health?.control_plane ?? "checking..."}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Globe className="h-4 w-4 text-emerald-500" /> Rust Mail Engine (:8080)
              </div>
              <div className="mt-2 text-lg font-semibold capitalize">
                {health?.mail_engine ?? "checking..."}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <RefreshCw className="h-4 w-4 text-amber-500" /> System Updates
              </div>
              <div className="mt-2 text-lg font-semibold">Up to date (v{health?.version ?? "0.1.0"})</div>
            </div>
          </div>
        </main>
      )}

      {mode === "setup" && (
        <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 p-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-lg font-semibold">Setup Wizard — P0 Bootstrap</h1>
                <p className="mt-1 text-sm text-slate-500">
                  Forward-only MySQL 8 migrations, Argon2id admin creation, and irreversible setup lock.
                </p>
              </div>
              {setupCompleted && (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  Setup Locked
                </span>
              )}
            </div>

            {!setupCompleted ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSetupMsg(null);
                  const res = await fetch("/api/v1/setup", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(setupForm),
                  });
                  const data = await res.json();
                  if (data.success) {
                    setSetupCompleted(true);
                    setSetupMsg("Installation completed and locked.");
                  } else {
                    setSetupMsg(data.error?.message ?? "Setup failed.");
                  }
                }}
                className="mt-5 grid gap-3 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  value={setupForm.mail_hostname}
                  onChange={(e) => setSetupForm({ ...setupForm, mail_hostname: e.target.value })}
                  placeholder="Mail Hostname (mail.company.com)"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="email"
                  required
                  value={setupForm.admin_email}
                  onChange={(e) => setSetupForm({ ...setupForm, admin_email: e.target.value })}
                  placeholder="Admin Email"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="text"
                  required
                  value={setupForm.admin_display_name}
                  onChange={(e) => setSetupForm({ ...setupForm, admin_display_name: e.target.value })}
                  placeholder="Display Name"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="password"
                  required
                  minLength={12}
                  value={setupForm.admin_password}
                  onChange={(e) => setSetupForm({ ...setupForm, admin_password: e.target.value })}
                  placeholder="Admin Password (min 12 chars)"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <div className="flex items-center justify-between sm:col-span-2">
                  <span className="text-xs text-slate-500">{setupMsg ?? ""}</span>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    Initialize & Lock Setup
                  </button>
                </div>
              </form>
            ) : (
              <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
                Setup is complete and locked. Use the Admin login to manage domains and mailboxes.
              </p>
            )}

            <ol className="mt-6 space-y-2 text-sm">
              {[
                "Environment & Outbound Port 25 Validation",
                "Server & Mail Hostname Configuration",
                "Secure Secret Generation (.env & Internal HMAC)",
                "Forward-Only MySQL 8 Schema Initialization",
                "Start & Verify Rust + Next.js Services",
                "DNS Setup & Admin Login",
              ].map((step, i) => (
                <li
                  key={step}
                  className="flex items-center gap-3 rounded-lg border border-slate-100 px-4 py-2.5 dark:border-slate-800"
                >
                  <CheckCircle2 className="h-4 w-4 text-indigo-500" />
                  <span className="font-medium">
                    Step {i + 1}: {step}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </main>
      )}

      {/* Compose Modal */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h2 className="text-sm font-semibold">New Message</h2>
              <button
                onClick={() => setComposeOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setComposeOpen(false);
              }}
              className="mt-4 space-y-3"
            >
              <input
                type="email"
                required
                placeholder="To (e.g. team@company.com)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                type="text"
                required
                placeholder="Subject"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
              />
              <textarea
                rows={6}
                placeholder="Write your message..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Send
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
