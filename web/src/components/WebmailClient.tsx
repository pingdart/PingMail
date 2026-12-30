"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Inbox,
  Send,
  FileText,
  Archive,
  ShieldAlert,
  Trash2,
  Plus,
  Search,
  Star,
  Mail,
  Users,
  Settings,
  LogOut,
  X,
  RotateCcw,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  Shield,
  Paperclip,
  FolderKanban,
  Moon,
  RefreshCw,
  Sun,
  LayoutGrid,
  Calendar,
  CheckSquare,
  FolderOpen,
  Bell,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { sanitizeEmailHtml } from "@/lib/html-sanitizer";

interface FolderItem {
  id: string;
  name: string;
  unread_count: number;
  total_count: number;
}

interface MessageSummary {
  id: string;
  folder_id: string;
  imap_uid: number;
  from_addr: string;
  subject: string;
  snippet: string;
  is_read: boolean;
  is_starred: boolean;
  received_at: string;
}

interface AttachmentItem {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
}

function folderIcon(name: string) {
  switch (name) {
    case "INBOX":
      return Inbox;
    case "Sent":
      return Send;
    case "Drafts":
      return FileText;
    case "Archive":
      return Archive;
    case "Spam":
      return ShieldAlert;
    case "Trash":
      return Trash2;
    default:
      return Mail;
  }
}

export interface WebmailClientProps {
  onAuthChange?: (authenticated: boolean) => void;
  onNavigateMode?: (mode: "admin" | "webmail" | "setup") => void;
  version?: string;
  setupCompleted?: boolean;
  darkMode?: boolean;
  onToggleTheme?: () => void;
  embeddedInWorkspace?: boolean;
}

export function WebmailClient({
  onAuthChange,
  onNavigateMode,
  version = "0.1.0",
  setupCompleted = true,
  darkMode = false,
  onToggleTheme,
  embeddedInWorkspace = false,
}: WebmailClientProps) {
  const [mailboxEmail, setMailboxEmail] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [selectedMsg, setSelectedMsg] = useState<MessageSummary | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [subView, setSubView] = useState<"mail" | "contacts" | "settings">("mail");

  const [composeOpen, setComposeOpen] = useState(false);
  const [appsDrawerOpen, setAppsDrawerOpen] = useState(false);
  const [composeForm, setComposeForm] = useState({
    to: "",
    cc: "",
    subject: "",
    text_body: "",
  });
  const [draftState, setDraftState] = useState<{ id: string; version: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [contacts, setContacts] = useState<{ id: string; name: string; email: string }[]>([]);
  const [newContact, setNewContact] = useState({ name: "", email: "" });
  const [signature, setSignature] = useState("");

  const loadFolders = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/mail/folders").then((r) => r.json()).catch(() => null);
      if (res?.success) {
        const email = String(res.data.mailbox.email);
        setMailboxEmail(email);
        try {
          window.sessionStorage.setItem("pingdart_webmail_email", email);
        } catch {
          // ignore storage errors
        }
        onAuthChange?.(true);
        setFolders(res.data.folders);
        if (res.data.folders.length > 0) {
          setActiveFolderId((prev) => prev ?? res.data.folders[0].id);
        }
      } else {
        setMailboxEmail(null);
        try {
          window.sessionStorage.removeItem("pingdart_webmail_email");
        } catch {
          // ignore storage errors
        }
        onAuthChange?.(false);
      }
    } finally {
      setAuthChecked(true);
    }
  }, [onAuthChange]);

  const loadMessages = useCallback(async () => {
    if (!mailboxEmail) return;
    const url = searchQuery.trim()
      ? `/api/v1/mail/search?q=${encodeURIComponent(searchQuery.trim())}`
      : activeFolderId
        ? `/api/v1/mail/messages?folder_id=${encodeURIComponent(activeFolderId)}`
        : null;
    if (!url) return;

    const res = await fetch(url).then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setMessages(res.data.messages);
    }
  }, [mailboxEmail, activeFolderId, searchQuery]);

  useEffect(() => {
    try {
      const cached = window.sessionStorage.getItem("pingdart_webmail_email");
      if (cached) {
        setMailboxEmail(cached);
        setAuthChecked(true);
      }
    } catch {
      // ignore storage errors
    }
    loadFolders();
  }, [loadFolders]);

  const handleMailboxLogout = useCallback(async () => {
    await fetch("/api/v1/mail/auth/logout", { method: "POST" });
    setMailboxEmail(null);
    try {
      window.sessionStorage.removeItem("pingdart_webmail_email");
    } catch {
      // ignore storage errors
    }
    onAuthChange?.(false);
  }, [onAuthChange]);

  useEffect(() => {
    window.addEventListener("pingdart-webmail-logout", handleMailboxLogout);
    return () => window.removeEventListener("pingdart-webmail-logout", handleMailboxLogout);
  }, [handleMailboxLogout]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  if (!authChecked && !mailboxEmail) {
    return (
      <div className="flex min-h-screen flex-1 flex-col items-center justify-center bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] text-white">
        <div className="flex flex-col items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-[10px] border border-white/15 bg-white/10 shadow-lg backdrop-blur-md">
            <img src="/logo.png" alt="PingMail" className="h-9 w-9 object-contain" />
          </div>
          <div className="flex items-center gap-2.5 text-sm font-semibold text-cyan-200">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-300 border-t-transparent" />
            Loading Webmail...
          </div>
        </div>
      </div>
    );
  }

  if (!mailboxEmail) {
    return (
      <div className="relative flex min-h-screen flex-1 items-center justify-center overflow-hidden bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] px-6 py-10 text-white">
        {/* Subtle Ambient Cyan Glows */}
        <div className="pointer-events-none absolute -bottom-32 -left-24 h-96 w-96 rounded-full bg-[#67F5FF]/10 blur-3xl" />
        <div className="pointer-events-none absolute -top-24 right-1/4 h-80 w-80 rounded-full bg-[#0891b2]/15 blur-3xl" />

        <div className="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-10 lg:grid-cols-12">
          {/* Left Side: Branding & 3x2 Webmail Feature Grid */}
          <div className="space-y-6 lg:col-span-7">
            <div className="flex items-center gap-3.5">
              <img
                src="/logo.png"
                alt="PingMail"
                className="h-11 w-11 object-contain"
              />
              <div>
                <div className="text-2xl font-bold tracking-tight text-white">
                  PingMail
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span>Webmail &amp; Mailbox Portal</span>
                  <span className="rounded-full border border-[#67F5FF]/40 bg-[#67F5FF]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#67F5FF]">
                    v{version}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl font-bold leading-tight tracking-tight text-white sm:text-4xl">
                Fast, Secure Webmail for Your Domain
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-slate-300">
                Access your inbox, send authenticated emails via Rust SMTP, manage folders and contacts, and stay protected with HTML sanitization.
              </p>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-3">
              {[
                { icon: Inbox, title: "IMAP UID Synchronization" },
                { icon: Shield, title: "Sanitized HTML & Image Guard" },
                { icon: Paperclip, title: "Compose, Reply & Attachments" },
                { icon: FileText, title: "Autosave Drafts & Recovery" },
                { icon: Search, title: "Full-Text Search & Folders" },
                { icon: FolderKanban, title: "Contacts, Signatures & Settings" },
              ].map(({ icon: CardIcon, title }) => (
                <div
                  key={title}
                  className="rounded-[10px] border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xs transition hover:border-[#67F5FF]/30 hover:bg-white/[0.07]"
                >
                  <CardIcon className="h-5 w-5 text-[#67F5FF]" />
                  <div className="mt-3 text-xs font-medium leading-snug text-slate-100">
                    {title}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Side: White Floating Login Card */}
          <div className="flex justify-center lg:col-span-5 lg:justify-end">
            <div className="w-full max-w-md rounded-[16px] bg-white p-8 text-slate-900 shadow-[0_0_55px_rgba(103,245,255,0.22)]">
              <div className="flex flex-col items-center text-center">
                <img
                  src="/icon.png"
                  alt="PingMail"
                  className="h-12 w-12 rounded-[12px] object-contain shadow-md"
                />
                <div className="mt-3 text-xl font-bold tracking-tight text-[#06122E]">
                  PingMail
                </div>
                <h2 className="mt-0.5 text-sm font-bold text-slate-800">
                  Webmail Sign In
                </h2>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                  Sign in with your mailbox email and password to access your inbox.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setLoginError(null);
                  const res = await fetch("/api/v1/mail/auth/login", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(loginForm),
                  });
                  const data = await res.json();
                  if (data.success) {
                    setLoginForm({ email: "", password: "" });
                    await loadFolders();
                  } else {
                    setLoginError(data.error?.message ?? "Login failed.");
                  }
                }}
                className="mt-6 space-y-4"
              >
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <Mail className="h-3.5 w-3.5 text-slate-500" />
                    Mailbox Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={loginForm.email}
                      onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                      placeholder="you@company.com"
                      className="w-full border border-slate-200 bg-slate-50/70 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-[#0891b2] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <Lock className="h-3.5 w-3.5 text-slate-500" />
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={loginForm.password}
                      onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                      placeholder="••••••••••••"
                      className="w-full border border-slate-200 bg-slate-50/70 pl-10 pr-10 text-sm text-slate-900 outline-none focus:border-[#0891b2] focus:bg-white"
                    />
                    <button
                      type="button"
                      data-icon-btn
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {loginError && <p className="text-xs font-medium text-rose-600">{loginError}</p>}

                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 bg-gradient-to-r from-[#0891b2] via-[#0a4d7c] to-[#06122E] px-4 py-2.5 text-sm font-semibold text-white shadow-md transition hover:opacity-95"
                >
                  Open Webmail <ArrowRight className="h-4 w-4" />
                </button>

                <div className="flex items-center justify-between pt-0.5 text-xs text-slate-600">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      defaultChecked
                      className="h-3.5 w-3.5 rounded accent-[#0891b2]"
                    />
                    <span>Remember me</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setLoginError("Contact your domain administrator to reset your mailbox password.")
                    }
                    className="font-medium text-[#0891b2] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              </form>

              {onNavigateMode && (
                <div className="mt-6">
                  <div className="relative flex items-center justify-center">
                    <div className="w-full border-t border-slate-200" />
                    <span className="absolute bg-white px-3 text-[11px] font-medium text-slate-400">
                      Quick Access
                    </span>
                  </div>
                  <div className={`mt-4 grid gap-3 ${!setupCompleted ? "grid-cols-2" : "grid-cols-1"}`}>
                    <button
                      type="button"
                      onClick={() => onNavigateMode("admin")}
                      className="flex items-center justify-center gap-2 border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                    >
                      <Shield className="h-3.5 w-3.5 text-slate-500" />
                      Admin Sign In
                    </button>
                    {!setupCompleted && (
                      <button
                        type="button"
                        onClick={() => onNavigateMode("setup")}
                        className="flex items-center justify-center gap-2 border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-500" />
                        System Setup
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeFolder = folders.find((f) => f.id === activeFolderId) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#f1f5f9] dark:bg-[#06131c]">
      {/* Single Unified Webmail Header (hidden when embedded in WorkspaceShell) */}
      {!embeddedInWorkspace && (
      <header className="sticky top-0 z-30 flex h-16 shrink-0 items-stretch border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-white/10 dark:bg-[#06131c]/95">
        {/* Midnight Navy Brand Cap aligned with Sidebar */}
        <div className="flex shrink-0 items-center justify-between gap-3 bg-[#06122E] px-5 text-white md:w-64">
          <div className="flex items-center gap-2.5">
            <img src="/logo.png" alt="PingMail" className="h-8 w-8 object-contain" />
            <span className="text-base font-bold tracking-tight text-white">PingMail</span>
          </div>
          <span className="rounded-full border border-[#67F5FF]/40 bg-[#67F5FF]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#67F5FF]">
            v{version}
          </span>
        </div>

        {/* Search & User Actions */}
        <div className="flex flex-1 items-center justify-between gap-4 px-5 md:px-6">
          <div className="relative w-full max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSubView("mail");
                setSearchQuery(e.target.value);
              }}
              placeholder="Search subject, sender, or message..."
              className="w-full border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-xs text-slate-900 outline-none focus:border-[#0891b2] focus:bg-white dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
            />
          </div>

          <div className="flex items-center gap-2.5">
            {statusMsg && (
              <span className="hidden rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 sm:inline-flex dark:bg-emerald-500/15 dark:text-emerald-300">
                {statusMsg}
              </span>
            )}
            <button
              type="button"
              onClick={() => setAppsDrawerOpen(true)}
              className="flex items-center gap-2 rounded-full bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] shadow-xs transition hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E] dark:hover:bg-[#8cf7ff]"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Apps</span>
            </button>
            <button
              type="button"
              onClick={() => {
                loadFolders();
                loadMessages();
              }}
              className="flex items-center gap-1.5 border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200 dark:hover:bg-white/5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {onToggleTheme && (
              <button
                type="button"
                data-icon-btn
                onClick={onToggleTheme}
                title={darkMode ? "Switch to Light theme" : "Switch to Dark theme"}
                className="flex h-[42px] w-[42px] items-center justify-center border border-slate-200 bg-white text-slate-600 shadow-2xs transition hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-300 dark:hover:bg-white/5"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={handleMailboxLogout}
              className="flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
        {/* Midnight Navy Webmail Sidebar matching Admin Panel */}
        <aside className="flex w-full shrink-0 flex-col justify-between bg-gradient-to-b from-[#06122E] via-[#091c47] to-[#0e2a66] p-5 text-white md:h-full md:min-h-0 md:w-64 md:overflow-y-auto md:overscroll-contain">
        <div>
          <div className="rounded-[8px] border border-white/10 bg-white/5 p-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#67F5FF] text-xs font-bold text-[#06122E]">
                {mailboxEmail.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-white">Mailbox</div>
                <div className="truncate text-[11px] text-cyan-200/75">{mailboxEmail}</div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setComposeOpen(true);
              setDraftState(null);
            }}
            className="mt-4 flex w-full items-center justify-center gap-2 bg-[#67F5FF] px-4 py-2.5 text-xs font-bold text-[#06122E] shadow-sm transition hover:bg-[#8cf7ff]"
          >
            <Plus className="h-4 w-4" /> Compose Email
          </button>

          <div className="mt-5 px-2 text-[10px] font-semibold uppercase tracking-wider text-cyan-200/55">
            Folders
          </div>
          <ul className="mt-1.5 space-y-1">
            {folders.map((f) => {
              const Icon = folderIcon(f.name);
              const active = subView === "mail" && activeFolderId === f.id;
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSubView("mail");
                      setSearchQuery("");
                      setActiveFolderId(f.id);
                      setSelectedMsg(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-[8px] px-3 py-2 text-xs font-semibold transition ${active
                      ? "bg-white/12 text-[#67F5FF] shadow-sm"
                      : "text-slate-200/80 hover:bg-white/5 hover:text-white"
                      }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      {f.name}
                    </span>
                    {f.unread_count > 0 && (
                      <span className="rounded-full bg-[#67F5FF] px-2 py-0.5 text-[10px] font-bold text-[#06122E]">
                        {f.unread_count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="mt-5 px-2 text-[10px] font-semibold uppercase tracking-wider text-cyan-200/55">
            Workspace
          </div>
          <div className="mt-1.5 space-y-1">
            <button
              type="button"
              onClick={() => {
                setSubView("contacts");
                fetch("/api/v1/mail/contacts")
                  .then((r) => r.json())
                  .then((d) => d.success && setContacts(d.data.contacts));
              }}
              className={`flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-xs font-semibold transition ${subView === "contacts"
                ? "bg-white/12 text-[#67F5FF] shadow-sm"
                : "text-slate-200/80 hover:bg-white/5 hover:text-white"
                }`}
            >
              <Users className="h-4 w-4 shrink-0" /> Contacts
            </button>
            <button
              type="button"
              onClick={() => {
                setSubView("settings");
                fetch("/api/v1/mail/settings")
                  .then((r) => r.json())
                  .then((d) => d.success && setSignature(d.data.preferences.signature_html ?? ""));
              }}
              className={`flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-xs font-semibold transition ${subView === "settings"
                ? "bg-white/12 text-[#67F5FF] shadow-sm"
                : "text-slate-200/80 hover:bg-white/5 hover:text-white"
                }`}
            >
              <Settings className="h-4 w-4 shrink-0" /> Preferences
            </button>
          </div>
        </div>

        <div className="mt-6 border-t border-white/10 pt-3 text-[11px] text-cyan-200/60">
          <div className="flex items-center justify-between px-1">
            <span>Webmail Status</span>
            <span className="font-semibold text-emerald-300">Connected</span>
          </div>
        </div>
      </aside>

      {/* Right Main Area */}
      <div className="flex min-h-0 flex-1 flex-col bg-[#f1f5f9] dark:bg-[#06131c]">

        {subView === "contacts" && (
          <main className="mx-auto w-full max-w-2xl space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Contacts</h2>
              <button onClick={() => setSubView("mail")} className="text-xs text-indigo-600">
                Back to Mail
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch("/api/v1/mail/contacts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(newContact),
                });
                if ((await res.json()).success) {
                  setNewContact({ name: "", email: "" });
                  const list = await fetch("/api/v1/mail/contacts").then((r) => r.json());
                  if (list.success) setContacts(list.data.contacts);
                }
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                required
                value={newContact.name}
                onChange={(e) => setNewContact({ ...newContact, name: e.target.value })}
                placeholder="Name"
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                type="email"
                required
                value={newContact.email}
                onChange={(e) => setNewContact({ ...newContact, email: e.target.value })}
                placeholder="Email"
                className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white">
                Save
              </button>
            </form>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {contacts.map((c) => (
                <li key={c.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span>
                    <strong>{c.name}</strong> · {c.email}
                  </span>
                </li>
              ))}
            </ul>
          </main>
        )}

        {subView === "settings" && (
          <main className="mx-auto w-full max-w-2xl space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Webmail Preferences</h2>
              <button onClick={() => setSubView("mail")} className="text-xs text-indigo-600">
                Back to Mail
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await fetch("/api/v1/mail/settings", {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ signature_html: signature }),
                });
                setStatusMsg("Preferences saved.");
              }}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
            >
              <label className="block text-xs font-medium">Email Signature</label>
              <textarea
                rows={4}
                value={signature}
                onChange={(e) => setSignature(e.target.value)}
                className="w-full rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white">
                Save Preferences
              </button>
            </form>
          </main>
        )}

        {subView === "mail" && (
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[330px_1fr]">
            {/* Message List */}
            <section className="min-h-0 overflow-y-auto overscroll-contain border-r border-slate-200 bg-white dark:border-white/10 dark:bg-[#0b1d29]">
              <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                {searchQuery ? "Search Results" : activeFolder?.name ?? "Messages"} ({messages.length})
              </div>
              {messages.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">No messages.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {messages.map((m) => (
                    <li key={m.id}>
                      <button
                        onClick={async () => {
                          setSelectedMsg(m);
                          setAllowRemoteImages(false);
                          const detail = await fetch(`/api/v1/mail/messages/${m.id}`).then((r) =>
                            r.json()
                          );
                          if (detail.success) {
                            setAttachments(detail.data.attachments ?? []);
                          }
                          if (!m.is_read) {
                            await fetch(`/api/v1/mail/messages/${m.id}/read`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ is_read: true }),
                            });
                            await loadMessages();
                          }
                        }}
                        className={`w-full px-4 py-3 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-900 ${selectedMsg?.id === m.id ? "bg-indigo-50/60 dark:bg-slate-900" : ""
                          }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className={m.is_read ? "text-slate-600" : "font-semibold"}>
                            {m.from_addr}
                          </span>
                          <Star
                            className={`h-3.5 w-3.5 ${m.is_starred ? "fill-amber-400 text-amber-400" : "text-slate-300"
                              }`}
                          />
                        </div>
                        <div className="mt-1 truncate font-medium">{m.subject || "(No subject)"}</div>
                        <div className="mt-0.5 truncate text-slate-500">{m.snippet}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Reading Pane */}
            <main className="bg-slate-50 p-6 dark:bg-slate-950">
              {!selectedMsg ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  Select a message to read
                </div>
              ) : (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                    <div>
                      <h2 className="text-base font-semibold">{selectedMsg.subject || "(No subject)"}</h2>
                      <p className="mt-1 text-xs text-slate-500">From: {selectedMsg.from_addr}</p>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch("/api/v1/workspace/tasks", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              title: selectedMsg.subject || "Follow up on email",
                              description: `From: ${selectedMsg.from_addr}`,
                              source_message_id: selectedMsg.id,
                            }),
                          }).then((r) => r.json());
                          setStatusMsg(
                            res?.success
                              ? "Created task from email."
                              : res?.error?.message ?? "Could not create task."
                          );
                        }}
                        className="rounded border border-cyan-200 bg-cyan-50 px-2.5 py-1 font-semibold text-[#0891b2] hover:bg-cyan-100 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-[#67F5FF]"
                      >
                        + Create Task
                      </button>
                      <button
                        onClick={() => setAllowRemoteImages((v) => !v)}
                        className="rounded border border-slate-200 px-2.5 py-1 dark:border-slate-700"
                      >
                        {allowRemoteImages ? "Hide Remote Images" : "Load Remote Images"}
                      </button>
                      {activeFolder?.name === "Trash" && (
                        <button
                          onClick={async () => {
                            await fetch(`/api/v1/mail/messages/${selectedMsg.id}/move`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ restore: true }),
                            });
                            setSelectedMsg(null);
                            await loadMessages();
                          }}
                          className="flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 dark:border-slate-700"
                        >
                          <RotateCcw className="h-3 w-3" /> Restore
                        </button>
                      )}
                      <button
                        onClick={async () => {
                          await fetch(`/api/v1/mail/messages/${selectedMsg.id}`, {
                            method: "DELETE",
                          });
                          setSelectedMsg(null);
                          await loadMessages();
                          await loadFolders();
                        }}
                        className="rounded border border-rose-200 px-2.5 py-1 text-rose-600 dark:border-rose-900"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Sandboxed HTML preview */}
                  <iframe
                    title="Email Content"
                    sandbox=""
                    srcDoc={sanitizeEmailHtml(`<p>${selectedMsg.snippet}</p>`, {
                      allowRemoteImages,
                    })}
                    className="h-64 w-full rounded border border-slate-100 bg-white dark:border-slate-800"
                  />

                  {attachments.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-slate-500">Attachments</div>
                      <div className="flex flex-wrap gap-2">
                        {attachments.map((att) => (
                          <a
                            key={att.id}
                            href={`/api/v1/mail/attachments/${att.id}`}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs hover:bg-slate-50 dark:border-slate-700"
                          >
                            {att.filename} ({att.size_bytes} B)
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </main>
          </div>
        )}

        {/* Compose Modal */}
        {composeOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                <h2 className="text-sm font-semibold">Compose Message</h2>
                <button onClick={() => setComposeOpen(false)}>
                  <X className="h-4 w-4 text-slate-400" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await fetch("/api/v1/mail/send", {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      "Idempotency-Key": crypto.randomUUID(),
                    },
                    body: JSON.stringify({
                      to: composeForm.to.split(",").map((s) => s.trim()).filter(Boolean),
                      cc: composeForm.cc.split(",").map((s) => s.trim()).filter(Boolean),
                      subject: composeForm.subject,
                      text_body: composeForm.text_body,
                    }),
                  });
                  const data = await res.json();
                  if (data.success) {
                    setComposeOpen(false);
                    setComposeForm({ to: "", cc: "", subject: "", text_body: "" });
                    setStatusMsg(`Queued (trace ${data.data.trace_id})`);
                    await loadFolders();
                  } else {
                    setStatusMsg(data.error?.message ?? "Send failed.");
                  }
                }}
                className="mt-4 space-y-3 text-xs"
              >
                <input
                  type="text"
                  required
                  value={composeForm.to}
                  onChange={(e) => setComposeForm({ ...composeForm, to: e.target.value })}
                  placeholder="To (comma-separated)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="text"
                  value={composeForm.cc}
                  onChange={(e) => setComposeForm({ ...composeForm, cc: e.target.value })}
                  placeholder="CC (optional)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="text"
                  required
                  value={composeForm.subject}
                  onChange={(e) => setComposeForm({ ...composeForm, subject: e.target.value })}
                  placeholder="Subject"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
                <textarea
                  rows={6}
                  value={composeForm.text_body}
                  onChange={(e) => setComposeForm({ ...composeForm, text_body: e.target.value })}
                  placeholder="Write your message..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!draftState) {
                        const res = await fetch("/api/v1/mail/drafts", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            to_addrs: composeForm.to,
                            cc_addrs: composeForm.cc,
                            subject: composeForm.subject,
                            text_body: composeForm.text_body,
                          }),
                        }).then((r) => r.json());
                        if (res.success) {
                          setDraftState(res.data.draft);
                          setStatusMsg("Draft saved (v1).");
                        }
                      } else {
                        const res = await fetch(`/api/v1/mail/drafts/${draftState.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            expected_version: draftState.version,
                            to_addrs: composeForm.to,
                            cc_addrs: composeForm.cc,
                            subject: composeForm.subject,
                            text_body: composeForm.text_body,
                          }),
                        }).then((r) => r.json());
                        if (res.success) {
                          setDraftState({ id: draftState.id, version: res.data.version });
                          setStatusMsg(`Draft saved (v${res.data.version}).`);
                        } else {
                          setStatusMsg(res.error?.message ?? "Draft conflict.");
                        }
                      }
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700"
                  >
                    Save Draft
                  </button>
                  <button
                    type="submit"
                    className="bg-[#06122E] px-5 py-2 font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                  >
                    Send
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
      </div>

      {/* Right-Side Workspace Apps Slide-Over Drawer */}
      {appsDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={() => setAppsDrawerOpen(false)}
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] transition-opacity"
          />
          <aside className="relative z-10 flex h-full w-80 max-w-[90vw] flex-col justify-between border-l border-slate-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-[#06131c]">
            <div className="space-y-5 overflow-y-auto pr-1">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#06122E] text-[#67F5FF]">
                    <LayoutGrid className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      PingMail Apps
                    </h3>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {mailboxEmail}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  data-icon-btn
                  onClick={() => setAppsDrawerOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <div className="mb-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Productivity Suite
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { label: "Mail", desc: "Inbox & SMTP", href: "/workspace/mail", Icon: Mail },
                      { label: "Contacts", desc: "Directory & CSV", href: "/workspace/contacts", Icon: Users },
                      { label: "Calendar", desc: "Events & ICS", href: "/workspace/calendar", Icon: Calendar },
                      { label: "Tasks", desc: "Kanban & Lists", href: "/workspace/tasks", Icon: CheckSquare },
                      { label: "Drive", desc: "Files & Shares", href: "/workspace/drive", Icon: FolderOpen },
                      { label: "Alerts", desc: "Notifications", href: "/workspace/notifications", Icon: Bell },
                    ] as const
                  ).map(({ label, desc, href, Icon }) => (
                    <a
                      key={label}
                      href={href}
                      onClick={() => setAppsDrawerOpen(false)}
                      className="group flex flex-col gap-2 rounded-[10px] border border-slate-200 bg-slate-50/70 p-3 transition hover:border-[#0891b2] hover:bg-white dark:border-white/10 dark:bg-[#0b1d29] dark:hover:border-[#67F5FF]"
                    >
                      <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#06122E] text-[#67F5FF] transition group-hover:scale-105">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {label}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {desc}
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Coming Soon
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { label: "Team Chat", Icon: MessageSquare },
                      { label: "Invoices", Icon: FileText },
                      { label: "AI Assistant", Icon: Sparkles },
                    ] as const
                  ).map(({ label, Icon }) => (
                    <div
                      key={label}
                      className="flex items-center gap-2 rounded-[8px] border border-dashed border-slate-200 px-3 py-2 opacity-55 dark:border-white/10"
                    >
                      <Icon className="h-3.5 w-3.5 text-slate-400" />
                      <span className="text-[11px] font-semibold text-slate-500">
                        {label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4 dark:border-white/10">
              <a
                href="/workspace"
                onClick={() => setAppsDrawerOpen(false)}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#06122E] px-4 py-2.5 text-xs font-semibold text-[#67F5FF] transition hover:bg-[#0c214e]"
              >
                Open Workspace Hub <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
