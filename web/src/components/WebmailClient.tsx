"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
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
  Reply,
  Forward,
  Loader2,
  Download,
  User,
  Volume2,
  VolumeX,
} from "lucide-react";
import { sanitizeEmailHtml } from "@/lib/html-sanitizer";
import { formatLocalDateTime, formatMailListDate } from "@/lib/date-utils";
import { WorkspaceCalendarApp } from "./WorkspaceCalendarApp";
import { WorkspaceContactsApp } from "./WorkspaceContactsApp";
import { WorkspaceDriveApp } from "./WorkspaceDriveApp";
import { WorkspaceNotificationsApp } from "./WorkspaceNotificationsApp";
import { WorkspaceSettingsApp } from "./WorkspaceSettingsApp";
import { WorkspaceTasksApp } from "./WorkspaceTasksApp";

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
  from_display_name?: string;
  to_addrs?: string;
  to_display_name?: string;
  cc_addrs?: string;
  attachment_count?: number;
  avatar_v?: number;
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

interface ThreadMessage {
  id: string;
  folder_id: string;
  folder_name: string;
  from_addr: string;
  to_addrs: string;
  cc_addrs: string;
  subject: string;
  snippet: string;
  text_body: string;
  html_body: string;
  received_at: string;
  is_read: boolean;
}

interface DraftItem {
  id: string;
  version: number;
  to_addrs: string;
  cc_addrs: string;
  bcc_addrs: string;
  subject: string;
  html_body: string;
  text_body: string;
  in_reply_to: string | null;
  updated_at: string;
}

function splitQuotedReply(text: string): {
  mainText: string;
  quotedHeader: string | null;
  quotedText: string | null;
} {
  const match = text.match(/\n?---\s*(On .+?\bwrote|Forwarded message)\s*---\r?\n([\s\S]*)$/i);
  if (!match || match.index === undefined) {
    return { mainText: text, quotedHeader: null, quotedText: null };
  }
  return {
    mainText: text.slice(0, match.index).trimEnd(),
    quotedHeader: match[1].trim(),
    quotedText: match[2].trim(),
  };
}

function playMailChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66]; // A5 -> D6 crisp notification chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.25);
    });
    setTimeout(() => {
      ctx.close().catch(() => { });
    }, 600);
  } catch {
    // Ignore autoplay restrictions before user gesture
  }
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

interface RecipientSuggestion {
  email: string;
  name: string;
  source: "recent" | "team" | "contact";
}

function EmailTagInput({
  label,
  value,
  onChange,
  placeholder,
  required = false,
  suggestions = [],
  avatarVersion = 1,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  required?: boolean;
  suggestions?: RecipientSuggestion[];
  avatarVersion?: number;
}) {
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const tags = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const selectedSet = new Set(tags.map((t) => t.toLowerCase()));
  const q = draft.trim().toLowerCase();
  const filteredSuggestions = suggestions
    .filter((s) => {
      if (selectedSet.has(s.email.toLowerCase())) return false;
      if (!q) return true;
      return s.email.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
    })
    .slice(0, 8);

  const commitEmails = (raw: string) => {
    const incoming = raw
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (incoming.length === 0) return;
    const existingLower = new Set(tags.map((t) => t.toLowerCase()));
    const next = [...tags];
    for (const item of incoming) {
      if (!existingLower.has(item)) {
        existingLower.add(item);
        next.push(item);
      }
    }
    onChange(next.join(", "));
    setDraft("");
    setActiveIndex(0);
  };

  const removeTag = (index: number) => {
    const next = tags.filter((_, i) => i !== index);
    onChange(next.join(", "));
  };

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-2.5 py-1.5 focus-within:border-[#0891b2] focus-within:ring-1 focus-within:ring-[#0891b2] dark:border-slate-700 dark:bg-slate-800">
        <span className="shrink-0 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          {label}:
        </span>
        {tags.map((tag, idx) => (
          <span
            key={`${tag}-${idx}`}
            className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
          >
            <span>{tag}</span>
            <button
              type="button"
              data-icon-btn="true"
              onClick={() => removeTag(idx)}
              aria-label={`Remove ${tag}`}
              className="!h-3.5 !w-3.5 !min-h-0 !rounded-[3px] text-slate-400 hover:text-rose-500"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          required={required && tags.length === 0}
          value={draft}
          onFocus={() => {
            setOpen(true);
            setActiveIndex(0);
          }}
          onChange={(e) => {
            const val = e.target.value;
            setOpen(true);
            setActiveIndex(0);
            if (val.includes(",") || val.includes(";")) {
              commitEmails(val);
            } else {
              setDraft(val);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && open && filteredSuggestions.length > 0) {
              e.preventDefault();
              setActiveIndex((i) => (i + 1) % filteredSuggestions.length);
            } else if (e.key === "ArrowUp" && open && filteredSuggestions.length > 0) {
              e.preventDefault();
              setActiveIndex((i) => (i - 1 + filteredSuggestions.length) % filteredSuggestions.length);
            } else if (e.key === "Escape") {
              setOpen(false);
            } else if (e.key === "Enter" || e.key === "Tab") {
              if (open && filteredSuggestions.length > 0 && (e.key === "Enter" || draft.trim())) {
                const pick = filteredSuggestions[activeIndex] ?? filteredSuggestions[0];
                if (pick && (draft.trim() || e.key === "Enter")) {
                  e.preventDefault();
                  commitEmails(pick.email);
                  return;
                }
              }
              if (draft.trim()) {
                e.preventDefault();
                commitEmails(draft);
              }
            } else if (e.key === "Backspace" && !draft && tags.length > 0) {
              removeTag(tags.length - 1);
            }
          }}
          onBlur={() => {
            setTimeout(() => setOpen(false), 120);
            if (draft.trim() && draft.includes("@")) {
              commitEmails(draft);
            }
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (/[,;\s]/.test(pasted)) {
              e.preventDefault();
              commitEmails(pasted);
            }
          }}
          placeholder={tags.length === 0 ? placeholder : "Add another..."}
          className="min-w-[140px] flex-1 bg-transparent py-0.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
        />
      </div>

      {open && filteredSuggestions.length > 0 && (
        <ul className="absolute left-0 right-0 z-50 mt-1 max-h-52 overflow-y-auto rounded-[5px] border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {filteredSuggestions.map((s, idx) => (
            <li key={s.email}>
              <button
                type="button"
                data-card-btn="true"
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitEmails(s.email);
                  setOpen(true);
                }}
                className={`flex w-full items-center justify-between gap-2 !rounded-none px-3 py-1.5 text-left text-xs transition ${idx === activeIndex
                  ? "bg-cyan-50 text-slate-900 dark:bg-cyan-500/15 dark:text-white"
                  : "text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                  }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <SenderAvatar email={s.email} version={avatarVersion} size="sm" />
                  <div className="min-w-0">
                    {s.name && (
                      <div className="truncate font-semibold text-slate-900 dark:text-white">
                        {s.name}
                      </div>
                    )}
                    <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {s.email}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-[4px] bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium capitalize text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  {s.source}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const AVATAR_COLORS = [
  "#0f172a",
  "#0369a1",
  "#0f766e",
  "#4338ca",
  "#7c3aed",
  "#be123c",
  "#b45309",
];

function avatarBgForEmail(email: string): string {
  let hash = 0;
  for (let i = 0; i < email.length; i += 1) {
    hash = (hash * 31 + email.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function SenderAvatar({
  email,
  messageId,
  version,
  size = "sm",
}: {
  email: string;
  messageId?: string;
  version: number;
  size?: "sm" | "md";
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cleanEmail = (email || "?").trim();
  const initial = cleanEmail.charAt(0).toUpperCase();
  const dim = size === "md" ? "h-9 w-9 text-xs" : "h-8 w-8 text-[11px]";
  const isLocal = cleanEmail.toLowerCase().endsWith(".local");
  const shouldFetchImg = cleanEmail.includes("@") && (!isLocal || version > 1);
  const src = `/api/v1/mail/avatar?email=${encodeURIComponent(cleanEmail)}${
    !isLocal && messageId ? `&message_id=${encodeURIComponent(messageId)}` : ""
  }&v=${version}`;

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [cleanEmail, version]);

  return (
    <div
      style={{ backgroundColor: avatarBgForEmail(cleanEmail.toLowerCase()) }}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-[5px] font-bold text-white ring-1 ring-slate-200/60 dark:ring-slate-700 ${dim}`}
    >
      <span>{initial}</span>
      {shouldFetchImg && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={cleanEmail}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${loaded ? "opacity-100" : "opacity-0"
            }`}
        />
      )}
    </div>
  );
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
  const [loadingFolders, setLoadingFolders] = useState(true);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<MessageSummary | null>(null);
  const [selectedBody, setSelectedBody] = useState<{
    text_body: string;
    html_body: string;
    to_addrs: string;
    cc_addrs: string;
  } | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [threadMessages, setThreadMessages] = useState<ThreadMessage[]>([]);
  const [expandedThreadIds, setExpandedThreadIds] = useState<Record<string, boolean>>({});
  const [showQuotedIds, setShowQuotedIds] = useState<Record<string, boolean>>({});
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentItem | null>(null);
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);

  const router = useRouter();
  const pathname = usePathname();
  const [searchQuery, setSearchQuery] = useState("");
  type WebmailSubView =
    | "mail"
    | "contacts"
    | "calendar"
    | "tasks"
    | "drive"
    | "notifications"
    | "profile"
    | "settings";
  const pathFromSubView: Record<WebmailSubView, string> = {
    mail: "/webmail",
    contacts: "/webmail/contacts",
    calendar: "/webmail/calendar",
    tasks: "/webmail/tasks",
    drive: "/webmail/drive",
    notifications: "/webmail/alerts",
    profile: "/webmail/profile",
    settings: "/webmail/preferences",
  };
  const subViewFromPath = useCallback((p: string | null): WebmailSubView => {
    if (!p) return "mail";
    if (p.startsWith("/webmail/contacts")) return "contacts";
    if (p.startsWith("/webmail/calendar")) return "calendar";
    if (p.startsWith("/webmail/tasks")) return "tasks";
    if (p.startsWith("/webmail/drive")) return "drive";
    if (p.startsWith("/webmail/alerts")) return "notifications";
    if (p.startsWith("/webmail/profile")) return "profile";
    if (p.startsWith("/webmail/preferences")) return "settings";
    return "mail";
  }, []);
  const [subView, setSubView] = useState<WebmailSubView>(() => subViewFromPath(pathname));

  useEffect(() => {
    if (!embeddedInWorkspace && pathname?.startsWith("/webmail")) {
      setSubView(subViewFromPath(pathname));
    }
  }, [pathname, embeddedInWorkspace, subViewFromPath]);

  const navigateSubView = useCallback(
    (next: WebmailSubView) => {
      setSubView(next);
      if (!embeddedInWorkspace) {
        const target = pathFromSubView[next];
        if (pathname !== target) {
          router.push(target);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [embeddedInWorkspace, pathname, router]
  );

  const [composeOpen, setComposeOpen] = useState(false);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [selectedDraft, setSelectedDraft] = useState<DraftItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [recipientSuggestions, setRecipientSuggestions] = useState<RecipientSuggestion[]>([]);
  const [appsDrawerOpen, setAppsDrawerOpen] = useState(false);
  const [composeForm, setComposeForm] = useState({
    to: "",
    cc: "",
    bcc: "",
    subject: "",
    text_body: "",
    in_reply_to: "",
  });
  const [composeFiles, setComposeFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [draftState, setDraftState] = useState<{ id: string; version: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [contacts, setContacts] = useState<{ id: string; name: string; email: string }[]>([]);
  const [newContact, setNewContact] = useState({ name: "", email: "" });
  const [signature, setSignature] = useState("");
  const [profile, setProfile] = useState<{ display_name: string; avatar_url: string | null } | null>(
    null
  );
  const [avatarVersion, setAvatarVersion] = useState<number>(1);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem("pingmail_mail_sound") !== "false";
    } catch {
      return true;
    }
  });
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);
  const prevInboxUnreadRef = useRef<number | null>(null);
  const prevInboxTotalRef = useRef<number | null>(null);

  const loadProfile = useCallback(async () => {
    const res = await fetch("/api/v1/mail/profile").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setProfile({
        display_name: String(res.data.profile.display_name ?? ""),
        avatar_url: res.data.profile.avatar_url ?? null,
      });
    }
  }, []);

  const loadDrafts = useCallback(async () => {
    const res = await fetch("/api/v1/mail/drafts").then((r) => r.json()).catch(() => null);
    if (res?.success && Array.isArray(res.data.drafts)) {
      setDrafts(res.data.drafts);
    }
  }, []);

  const loadRecipientSuggestions = useCallback(async () => {
    const res = await fetch("/api/v1/mail/recipients").then((r) => r.json()).catch(() => null);
    if (res?.success && Array.isArray(res.data.suggestions)) {
      setRecipientSuggestions(res.data.suggestions);
    }
  }, []);

  const loadSignature = useCallback(async () => {
    const res = await fetch("/api/v1/mail/settings").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setSignature(String(res.data.preferences?.signature_html ?? ""));
    }
  }, []);

  const sigBlock = signature.trim() ? `\n\n--\n${signature.trim()}` : "";

  const loadFolders = useCallback(async (): Promise<boolean> => {
    let inboxChanged = false;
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
        const nextFolders: FolderItem[] = res.data.folders;
        setFolders(nextFolders);
        if (nextFolders.length > 0) {
          const inboxId = nextFolders.find((f) => f.name === "INBOX")?.id ?? nextFolders[0].id;
          setActiveFolderId((prev) =>
            prev && nextFolders.some((f) => f.id === prev) ? prev : inboxId
          );
        }
        const inbox = nextFolders.find((f) => f.name === "INBOX");
        if (inbox) {
          const nextUnread = Number(inbox.unread_count ?? 0);
          const nextTotal = Number(inbox.total_count ?? 0);
          if (
            (prevInboxUnreadRef.current !== null && nextUnread !== prevInboxUnreadRef.current) ||
            (prevInboxTotalRef.current !== null && nextTotal !== prevInboxTotalRef.current)
          ) {
            inboxChanged = true;
          }
          if (prevInboxUnreadRef.current !== null && nextUnread > prevInboxUnreadRef.current) {
            if (soundEnabledRef.current) {
              playMailChime();
            }
            if (typeof Notification !== "undefined" && Notification.permission === "granted") {
              try {
                new Notification("New Email — PingMail", {
                  body: `You have ${nextUnread} unread message(s) in INBOX.`,
                });
              } catch {
                // ignore notification errors
              }
            }
          }
          prevInboxUnreadRef.current = nextUnread;
          prevInboxTotalRef.current = nextTotal;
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
      setLoadingFolders(false);
    }
    return inboxChanged;
  }, [onAuthChange]);

  const loadMessages = useCallback(async () => {
    if (!mailboxEmail) return;
    const url = searchQuery.trim()
      ? `/api/v1/mail/search?q=${encodeURIComponent(searchQuery.trim())}`
      : activeFolderId
        ? `/api/v1/mail/messages?folder_id=${encodeURIComponent(activeFolderId)}`
        : null;
    if (!url) return;

    setLoadingMessages(true);
    setMessagesError(null);
    try {
      const resp = await fetch(url);
      const res = await resp.json().catch(() => null);
      if (resp.ok && res?.success) {
        setMessages(res.data.messages);
      } else {
        setMessagesError(
          res?.error?.message ?? `Failed to load messages (HTTP ${resp.status}).`
        );
      }
    } catch {
      setMessagesError("Network error while loading messages.");
    } finally {
      setLoadingMessages(false);
    }
  }, [mailboxEmail, activeFolderId, searchQuery]);

  useEffect(() => {
    if (!mailboxEmail) return;
    loadProfile();
    loadDrafts();
    loadRecipientSuggestions();
  }, [mailboxEmail, loadProfile, loadDrafts, loadRecipientSuggestions]);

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

  const saveDraftNow = useCallback(
    async (silent = false) => {
      const hasContent = Boolean(
        composeForm.to.trim() ||
        composeForm.cc.trim() ||
        composeForm.bcc.trim() ||
        composeForm.subject.trim() ||
        composeForm.text_body.trim()
      );
      if (!hasContent) return;

      if (!draftState) {
        const res = await fetch("/api/v1/mail/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            to_addrs: composeForm.to,
            cc_addrs: composeForm.cc,
            bcc_addrs: composeForm.bcc,
            subject: composeForm.subject,
            text_body: composeForm.text_body,
            in_reply_to: composeForm.in_reply_to || null,
          }),
        })
          .then((r) => r.json())
          .catch(() => null);
        if (res?.success) {
          setDraftState(res.data.draft);
          if (!silent) setStatusMsg("Draft saved.");
          await loadDrafts();
        } else if (!silent) {
          setStatusMsg(res?.error?.message ?? "Could not save draft.");
        }
      } else {
        const res = await fetch(`/api/v1/mail/drafts/${draftState.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expected_version: draftState.version,
            to_addrs: composeForm.to,
            cc_addrs: composeForm.cc,
            bcc_addrs: composeForm.bcc,
            subject: composeForm.subject,
            text_body: composeForm.text_body,
          }),
        })
          .then((r) => r.json())
          .catch(() => null);
        if (res?.success) {
          setDraftState({ id: draftState.id, version: res.data.version });
          if (!silent) setStatusMsg(`Draft saved (v${res.data.version}).`);
          await loadDrafts();
        } else if (!silent) {
          setStatusMsg(res?.error?.message ?? "Draft conflict.");
        }
      }
    },
    [composeForm, draftState, loadDrafts]
  );

  const hasComposeChanges = useCallback(() => {
    const trimmedBody = composeForm.text_body.trim();
    const trimmedSig = sigBlock.trim();
    const bodyHasContent = Boolean(trimmedBody && trimmedBody !== trimmedSig);
    return Boolean(
      composeForm.to.trim() ||
        composeForm.cc.trim() ||
        composeForm.bcc.trim() ||
        composeForm.subject.trim() ||
        bodyHasContent ||
        composeFiles.length > 0 ||
        draftState?.id
    );
  }, [composeForm, sigBlock, composeFiles.length, draftState?.id]);

  const discardCompose = useCallback(async () => {
    if (
      hasComposeChanges() &&
      !window.confirm("Discard this message? Any unsaved changes and draft will be deleted.")
    ) {
      return;
    }
    if (draftState?.id) {
      await fetch(`/api/v1/mail/drafts/${draftState.id}`, { method: "DELETE" }).catch(() => null);
      await loadDrafts();
    }
    setDraftState(null);
    setSelectedDraft(null);
    setComposeForm({ to: "", cc: "", bcc: "", subject: "", text_body: "", in_reply_to: "" });
    setShowCc(false);
    setShowBcc(false);
    setComposeFiles([]);
    setComposeOpen(false);
    setStatusMsg("Draft discarded.");
  }, [hasComposeChanges, draftState?.id, loadDrafts]);

  useEffect(() => {
    if (!composeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (hasComposeChanges()) {
          saveDraftNow(false).then(() => setComposeOpen(false));
        } else {
          setComposeOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composeOpen, hasComposeChanges, saveDraftNow]);

  const openDraftInCompose = useCallback((d: DraftItem) => {
    setComposeForm({
      to: d.to_addrs ?? "",
      cc: d.cc_addrs ?? "",
      bcc: d.bcc_addrs ?? "",
      subject: d.subject ?? "",
      text_body: d.text_body ?? "",
      in_reply_to: d.in_reply_to ?? "",
    });
    setShowCc(Boolean((d.cc_addrs ?? "").trim()));
    setShowBcc(Boolean((d.bcc_addrs ?? "").trim()));
    setComposeFiles([]);
    setDraftState({ id: d.id, version: d.version });
    setComposeOpen(true);
  }, []);

  const downloadAttachment = useCallback(async (att: AttachmentItem) => {
    try {
      const res = await fetch(`/api/v1/mail/attachments/${att.id}`);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        setStatusMsg(err?.error?.message ?? "Failed to download attachment.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = att.filename || "attachment";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setStatusMsg("Failed to download attachment.");
    }
  }, []);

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

  // Load profile, drafts, signature, and recipient suggestions once per authenticated session
  useEffect(() => {
    if (!mailboxEmail) return;
    loadProfile();
    loadDrafts();
    loadRecipientSuggestions();
    loadSignature();
  }, [mailboxEmail, loadProfile, loadDrafts, loadRecipientSuggestions, loadSignature]);

  useEffect(() => {
    window.addEventListener("pingdart-webmail-logout", handleMailboxLogout);
    return () => window.removeEventListener("pingdart-webmail-logout", handleMailboxLogout);
  }, [handleMailboxLogout]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  // Firebase-style instant push updates via SSE (zero polling)
  useEffect(() => {
    if (!mailboxEmail) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/v1/workspace/notifications/stream");
      es.addEventListener("notification", (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as {
            type?: string;
            app_key?: string;
          };
          if (payload.type === "profile_updated") {
            setAvatarVersion((v) => v + 1);
            if (subView === "mail") loadMessages();
            return;
          }
          if (payload.app_key === "mail") {
            loadFolders().then(() => {
              if (subView === "mail") loadMessages();
            });
          }
        } catch {
          // ignore malformed event
        }
      });
    } catch {
      // EventSource not supported
    }

    return () => {
      if (es) es.close();
    };
  }, [mailboxEmail, subView, loadFolders, loadMessages]);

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
                  navigateSubView("mail");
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
                data-icon-btn
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  try {
                    window.localStorage.setItem("pingmail_mail_sound", String(next));
                  } catch {
                    // ignore storage errors
                  }
                  if (next) {
                    playMailChime();
                    if (
                      typeof Notification !== "undefined" &&
                      Notification.permission === "default"
                    ) {
                      Notification.requestPermission().catch(() => { });
                    }
                  }
                }}
                title={
                  soundEnabled
                    ? "Notification sound ON (click to mute)"
                    : "Notification sound OFF (click to enable)"
                }
                className={`flex h-[42px] w-[42px] items-center justify-center border shadow-2xs transition ${soundEnabled
                  ? "border-cyan-200 bg-cyan-50 text-[#0891b2] hover:bg-cyan-100 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-[#67F5FF]"
                  : "border-slate-200 bg-white text-slate-400 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-500"
                  }`}
              >
                {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAvatarVersion((v) => v + 1);
                  loadFolders();
                  loadMessages();
                  loadDrafts();
                  loadRecipientSuggestions();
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
        <aside className="sidebar-scroll flex w-full shrink-0 flex-col justify-between bg-gradient-to-b from-[#06122E] via-[#091c47] to-[#0e2a66] p-5 text-white md:h-full md:min-h-0 md:w-64 md:overflow-y-auto md:overscroll-contain">
          <div>
            <button
              type="button"
              data-card-btn="true"
              onClick={() => navigateSubView("profile")}
              title="Update Profile, Display Picture & Password"
              className="w-full !rounded-[8px] border border-white/10 bg-white/5 p-3 text-left transition hover:border-[#67F5FF]/40 hover:bg-white/10"
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  {profile?.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={profile.avatar_url}
                      alt={profile.display_name || mailboxEmail}
                      className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/20"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#67F5FF] text-xs font-bold text-[#06122E]">
                      {(profile?.display_name || mailboxEmail).slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    {!profile ? (
                      <div className="h-3.5 w-24 animate-pulse rounded bg-white/20" />
                    ) : (
                      <div className="truncate text-xs font-bold text-white">
                        {profile.display_name || mailboxEmail}
                      </div>
                    )}
                    <div className="truncate text-[11px] text-cyan-200/75">{mailboxEmail}</div>
                  </div>
                </div>
                <span className="shrink-0 rounded-[4px] bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#67F5FF]">
                  Edit
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setComposeForm({ to: "", cc: "", bcc: "", subject: "", text_body: sigBlock, in_reply_to: "" });
                setShowCc(false);
                setShowBcc(false);
                setComposeFiles([]);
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
                        navigateSubView("mail");
                        setSearchQuery("");
                        setActiveFolderId(f.id);
                        setSelectedMsg(null);
                        setSelectedDraft(null);
                        setSelectedIds([]);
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
                      {(f.name === "Drafts" ? drafts.length : f.unread_count) > 0 && (
                        <span className="rounded-full bg-[#67F5FF] px-2 py-0.5 text-[10px] font-bold text-[#06122E]">
                          {f.name === "Drafts" ? drafts.length : f.unread_count}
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
              {(
                [
                  { key: "contacts", label: "Contacts", Icon: Users },
                  { key: "calendar", label: "Calendar", Icon: Calendar },
                  { key: "tasks", label: "Tasks", Icon: CheckSquare },
                  { key: "drive", label: "Drive", Icon: FolderOpen },
                  { key: "notifications", label: "Alerts", Icon: Bell },
                ] as const
              ).map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => navigateSubView(key)}
                  className={`flex w-full items-center gap-2.5 !rounded-[8px] px-3 py-2 text-xs font-semibold transition ${subView === key
                    ? "bg-white/15 text-[#67F5FF] shadow-sm"
                    : "bg-transparent text-slate-200/80 hover:bg-white/5 hover:text-white"
                    }`}
                >
                  <Icon className="h-4 w-4 shrink-0" /> {label}
                </button>
              ))}
              <button
                type="button"
                data-card-btn="true"
                onClick={() => navigateSubView("profile")}
                className={`flex w-full items-center gap-2.5 !rounded-[8px] px-3 py-2 text-xs font-semibold transition ${subView === "profile"
                  ? "bg-white/15 text-[#67F5FF] shadow-sm"
                  : "bg-transparent text-slate-200/80 hover:bg-white/5 hover:text-white"
                  }`}
              >
                <User className="h-4 w-4 shrink-0" /> Profile &amp; Password
              </button>
              <button
                type="button"
                data-card-btn="true"
                onClick={() => {
                  navigateSubView("settings");
                  fetch("/api/v1/mail/settings")
                    .then((r) => r.json())
                    .then((d) => d.success && setSignature(d.data.preferences.signature_html ?? ""));
                }}
                className={`flex w-full items-center gap-2.5 !rounded-[8px] px-3 py-2 text-xs font-semibold transition ${subView === "settings"
                  ? "bg-white/15 text-[#67F5FF] shadow-sm"
                  : "bg-transparent text-slate-200/80 hover:bg-white/5 hover:text-white"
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
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceContactsApp
                onComposeTo={(email) => {
                  setComposeForm({ to: email, cc: "", bcc: "", subject: "", text_body: sigBlock, in_reply_to: "" });
                  setComposeFiles([]);
                  setComposeOpen(true);
                }}
              />
            </div>
          )}

          {subView === "calendar" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceCalendarApp mailboxEmail={mailboxEmail} />
            </div>
          )}

          {subView === "tasks" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceTasksApp />
            </div>
          )}

          {subView === "drive" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceDriveApp />
            </div>
          )}

          {subView === "notifications" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceNotificationsApp />
            </div>
          )}

          {(subView === "settings" || subView === "profile") && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkspaceSettingsApp
                mailboxEmail={mailboxEmail}
                initialTab="profile"
                onBackToMail={() => navigateSubView("mail")}
                onProfileUpdated={() => {
                  loadProfile();
                  loadSignature();
                  setAvatarVersion((v) => v + 1);
                }}
              />
            </div>
          )}

          {subView === "mail" && (
            <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[330px_1fr]">
              {/* Message List */}
              <section className="min-h-0 overflow-y-auto overscroll-contain border-r border-slate-200 bg-white dark:border-white/10 dark:bg-[#0b1d29]">
                {(() => {
                  const isDraftsView = activeFolder?.name === "Drafts" && !searchQuery;
                  const currentIds = isDraftsView ? drafts.map((d) => d.id) : messages.map((m) => m.id);
                  const allSelected =
                    currentIds.length > 0 && currentIds.every((id) => selectedIds.includes(id));

                  const runBulk = async (
                    action: "delete" | "read" | "unread" | "archive" | "spam" | "restore"
                  ) => {
                    if (selectedIds.length === 0) return;
                    setBulkBusy(true);
                    try {
                      if (isDraftsView) {
                        await Promise.all(
                          selectedIds.map((id) => fetch(`/api/v1/mail/drafts/${id}`, { method: "DELETE" }))
                        );
                        if (selectedDraft && selectedIds.includes(selectedDraft.id)) {
                          setSelectedDraft(null);
                        }
                        setStatusMsg(`Deleted ${selectedIds.length} draft(s).`);
                        setSelectedIds([]);
                        await loadDrafts();
                        return;
                      }

                      if (action === "delete") {
                        for (const id of selectedIds) {
                          await fetch(`/api/v1/mail/messages/${id}`, { method: "DELETE" });
                        }
                        if (selectedMsg && selectedIds.includes(selectedMsg.id)) {
                          setSelectedMsg(null);
                          setSelectedBody(null);
                        }
                        setStatusMsg(
                          activeFolder?.name === "Trash"
                            ? `Permanently deleted ${selectedIds.length} message(s).`
                            : `Moved ${selectedIds.length} message(s) to Trash.`
                        );
                      } else if (action === "read" || action === "unread") {
                        const isRead = action === "read";
                        await Promise.all(
                          selectedIds.map((id) =>
                            fetch(`/api/v1/mail/messages/${id}/read`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ is_read: isRead }),
                            })
                          )
                        );
                        setStatusMsg(`Marked ${selectedIds.length} message(s) as ${action}.`);
                      } else {
                        const targetFolder =
                          action === "archive"
                            ? folders.find((f) => f.name === "Archive")
                            : action === "spam"
                              ? folders.find((f) => f.name === "Spam")
                              : null;
                        for (const id of selectedIds) {
                          await fetch(`/api/v1/mail/messages/${id}/move`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(
                              action === "restore"
                                ? { restore: true }
                                : { target_folder_id: targetFolder?.id ?? "" }
                            ),
                          });
                        }
                        if (selectedMsg && selectedIds.includes(selectedMsg.id)) {
                          setSelectedMsg(null);
                          setSelectedBody(null);
                        }
                        setStatusMsg(`Updated ${selectedIds.length} message(s).`);
                      }
                      setSelectedIds([]);
                      await loadMessages();
                      await loadFolders();
                    } finally {
                      setBulkBusy(false);
                    }
                  };

                  return (
                    <>
                      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                        <label className="flex cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            disabled={currentIds.length === 0}
                            onChange={() => setSelectedIds(allSelected ? [] : currentIds)}
                            title="Select all"
                            className="h-3.5 w-3.5 rounded accent-[#0891b2]"
                          />
                          <span>
                            {searchQuery.trim()
                              ? "Search Results (All Mail)"
                              : activeFolder?.name ?? (loadingFolders ? "Loading..." : "Messages")}
                          </span>
                        </label>
                        <span className="rounded-[5px] bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {(loadingFolders || (loadingMessages && messages.length === 0))
                            ? "…"
                            : currentIds.length}
                        </span>
                      </div>

                      {selectedIds.length > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-cyan-100 bg-cyan-50/70 px-3 py-2 text-[11px] dark:border-cyan-500/20 dark:bg-cyan-500/10">
                          <span className="font-semibold text-[#0891b2] dark:text-[#67F5FF]">
                            {selectedIds.length} selected
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            {!isDraftsView && (
                              <>
                                <button
                                  type="button"
                                  data-card-btn="true"
                                  disabled={bulkBusy}
                                  onClick={() => runBulk("read")}
                                  className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                >
                                  Read
                                </button>
                                <button
                                  type="button"
                                  data-card-btn="true"
                                  disabled={bulkBusy}
                                  onClick={() => runBulk("unread")}
                                  className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                >
                                  Unread
                                </button>
                                {activeFolder?.name === "Trash" ? (
                                  <button
                                    type="button"
                                    data-card-btn="true"
                                    disabled={bulkBusy}
                                    onClick={() => runBulk("restore")}
                                    className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    Restore
                                  </button>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      data-card-btn="true"
                                      disabled={bulkBusy}
                                      onClick={() => runBulk("archive")}
                                      className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                    >
                                      Archive
                                    </button>
                                    <button
                                      type="button"
                                      data-card-btn="true"
                                      disabled={bulkBusy}
                                      onClick={() => runBulk("spam")}
                                      className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                    >
                                      Spam
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                            <button
                              type="button"
                              data-card-btn="true"
                              disabled={bulkBusy}
                              onClick={() => runBulk("delete")}
                              className="!h-6 !min-h-0 !rounded-[4px] border border-rose-200 bg-white px-2 font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:bg-slate-800"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              data-card-btn="true"
                              onClick={() => setSelectedIds([])}
                              className="!h-6 !min-h-0 !rounded-[4px] px-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400"
                            >
                              Clear
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
                {activeFolder?.name === "Drafts" && !searchQuery ? (
                  drafts.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">No saved drafts.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {drafts.map((d) => {
                        const isSelected = selectedDraft?.id === d.id;
                        return (
                          <li key={d.id}>
                            <div
                              className={`group flex items-start justify-between gap-2.5 border-l-2 px-4 py-3 text-xs transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/70 ${isSelected
                                ? "border-l-[#06122E] bg-slate-50/90 dark:border-l-[#67F5FF] dark:bg-slate-900/90"
                                : "border-l-transparent"
                                }`}
                            >
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(d.id)}
                                onChange={() =>
                                  setSelectedIds((prev) =>
                                    prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                                  )
                                }
                                className={`mt-1 shrink-0 rounded accent-[#0891b2] transition-all ${selectedIds.length > 0
                                  ? "h-3.5 w-3.5 opacity-100"
                                  : "h-3.5 w-0 overflow-hidden opacity-0 group-hover:w-3.5 group-hover:opacity-100"
                                  }`}
                              />
                              <button
                                type="button"
                                data-card-btn="true"
                                onClick={() => {
                                  setSelectedDraft(d);
                                  setSelectedMsg(null);
                                }}
                                className="min-w-0 flex-1 !rounded-none text-left"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <span className="shrink-0 rounded-[4px] border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                                      Draft
                                    </span>
                                    <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                      {d.to_addrs || "(No recipients)"}
                                    </span>
                                  </div>
                                  <span className="shrink-0 text-[11px] text-slate-400">
                                    {formatMailListDate(d.updated_at)}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate font-semibold text-slate-900 dark:text-white">
                                  {d.subject || "(No subject)"}
                                </div>
                                <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {d.text_body || "(Empty draft)"}
                                </div>
                              </button>
                              <button
                                type="button"
                                data-icon-btn="true"
                                title="Delete draft"
                                onClick={async () => {
                                  await fetch(`/api/v1/mail/drafts/${d.id}`, { method: "DELETE" });
                                  if (selectedDraft?.id === d.id) setSelectedDraft(null);
                                  await loadDrafts();
                                }}
                                className="!h-7 !w-7 !min-h-0 shrink-0 !rounded-[5px] text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : (loadingFolders || (loadingMessages && messages.length === 0)) ? (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/80" aria-label="Loading messages">
                    {[0, 1, 2, 3, 4].map((idx) => (
                      <li key={`msg-skeleton-${idx}`} className="flex items-start gap-2.5 px-4 py-3">
                        <div className="h-8 w-8 shrink-0 animate-pulse rounded-[5px] bg-slate-200 dark:bg-slate-700" />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="h-3 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
                            <div className="h-2.5 w-10 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                          </div>
                          <div className="h-3 w-44 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
                          <div className="h-2.5 w-56 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : messagesError && messages.length === 0 ? (
                  <div className="p-6 text-center">
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {messagesError}
                    </p>
                    <button
                      type="button"
                      onClick={() => loadMessages()}
                      className="mt-2 rounded-[5px] border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      Retry
                    </button>
                  </div>
                ) : messages.length === 0 ? (
                  searchQuery.trim() ? (
                    <div className="p-6 text-center">
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        No results for &ldquo;{searchQuery.trim()}&rdquo; across your mailbox.
                      </p>
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="mt-2.5 rounded-[5px] border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        Clear Search
                      </button>
                    </div>
                  ) : (
                    <p className="p-6 text-center text-xs text-slate-500">No messages in this folder.</p>
                  )
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {messages.map((m) => {
                      const isSelected = selectedMsg?.id === m.id;
                      const isOutgoing =
                        activeFolder?.name === "Sent" ||
                        (mailboxEmail &&
                          m.from_addr.toLowerCase() === mailboxEmail.toLowerCase());
                      const toList = (m.to_addrs ?? "")
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const ccList = (m.cc_addrs ?? "")
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const allRecipients = [...toList, ...ccList];
                      const displayAddr = isOutgoing
                        ? toList[0] || ccList[0] || m.from_addr
                        : m.from_addr;
                      const displayLabel = isOutgoing
                        ? m.to_display_name || displayAddr
                        : m.from_display_name || displayAddr;
                      const meLower = (mailboxEmail ?? "").toLowerCase();
                      const isMeCc =
                        !isOutgoing &&
                        Boolean(meLower) &&
                        ccList.some((c) => c.toLowerCase() === meLower) &&
                        !toList.some((t) => t.toLowerCase() === meLower);
                      const extraRecipientsCount = isOutgoing
                        ? Math.max(0, allRecipients.length - 1)
                        : Math.max(0, allRecipients.length - 1);
                      const formattedTime = formatMailListDate(m.received_at);
                      return (
                        <li key={m.id}>
                          <div
                            className={`group flex w-full items-start gap-2.5 border-l-2 px-4 py-3 text-left text-xs transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/70 ${isSelected
                              ? "border-l-[#06122E] bg-slate-50/90 dark:border-l-[#67F5FF] dark:bg-slate-900/90"
                              : "border-l-transparent"
                              }`}
                          >
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(m.id)}
                              onChange={() =>
                                setSelectedIds((prev) =>
                                  prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id]
                                )
                              }
                              className={`mt-2 shrink-0 rounded accent-[#0891b2] transition-all ${selectedIds.length > 0
                                ? "h-3.5 w-3.5 opacity-100"
                                : "h-3.5 w-0 overflow-hidden opacity-0 group-hover:w-3.5 group-hover:opacity-100"
                                }`}
                            />
                            <button
                              type="button"
                              data-card-btn="true"
                              onClick={async () => {
                                setSelectedMsg(m);
                                setSelectedBody(null);
                                setThreadMessages([]);
                                setAllowRemoteImages(false);
                                const detail = await fetch(`/api/v1/mail/messages/${m.id}`).then((r) =>
                                  r.json()
                                );
                                if (detail.success) {
                                  setAttachments(detail.data.attachments ?? []);
                                  setSelectedBody({
                                    text_body: String(detail.data.message?.text_body ?? m.snippet ?? ""),
                                    html_body: String(detail.data.message?.html_body ?? ""),
                                    to_addrs: String(detail.data.message?.to_addrs ?? m.to_addrs ?? ""),
                                    cc_addrs: String(detail.data.message?.cc_addrs ?? m.cc_addrs ?? ""),
                                  });
                                  const tMsgs: ThreadMessage[] = Array.isArray(detail.data.thread_messages)
                                    ? detail.data.thread_messages
                                    : [];
                                  setThreadMessages(tMsgs);
                                  const nextExpanded: Record<string, boolean> = {};
                                  tMsgs.forEach((tm, idx) => {
                                    nextExpanded[tm.id] = tMsgs.length <= 4 || idx === tMsgs.length - 1 || tm.id === m.id;
                                  });
                                  setExpandedThreadIds(nextExpanded);
                                  setShowQuotedIds({});
                                }
                                if (!m.is_read) {
                                  await fetch(`/api/v1/mail/messages/${m.id}/read`, {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ is_read: true }),
                                  });
                                  await loadMessages();
                                  await loadFolders();
                                }
                              }}
                              className="flex min-w-0 flex-1 items-start gap-3 !rounded-none text-left"
                            >
                              <div className="mt-0.5">
                                <SenderAvatar
                                  email={displayAddr}
                                  messageId={m.id}
                                  version={isOutgoing ? avatarVersion : m.avatar_v || avatarVersion}
                                  size="sm"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    title={displayAddr}
                                    className={`truncate ${m.is_read
                                      ? "font-medium text-slate-600 dark:text-slate-300"
                                      : "font-bold text-slate-900 dark:text-white"
                                      }`}
                                  >
                                    {!m.is_read && (
                                      <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-cyan-500 align-middle" />
                                    )}
                                    {displayLabel}
                                  </span>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    {isMeCc && (
                                      <span
                                        title="You were CC'd on this email"
                                        className="rounded-[4px] border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
                                      >
                                        CC
                                      </span>
                                    )}
                                    {isOutgoing && ccList.length > 0 && (
                                      <span className="rounded-[4px] border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
                                        CC {ccList.length}
                                      </span>
                                    )}
                                    {extraRecipientsCount > 0 && (
                                      <span
                                        title={allRecipients.join(", ")}
                                        className="rounded-[4px] bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                      >
                                        +{extraRecipientsCount}
                                      </span>
                                    )}
                                    {(m.attachment_count ?? 0) > 0 && (
                                      <Paperclip className="h-3 w-3 text-slate-400" />
                                    )}
                                    <span className="text-[11px] text-slate-400">{formattedTime}</span>
                                    <Star
                                      className={`h-3.5 w-3.5 ${m.is_starred ? "fill-amber-400 text-amber-400" : "text-slate-300"
                                        }`}
                                    />
                                  </div>
                                </div>
                                <div
                                  className={`mt-0.5 truncate ${m.is_read
                                    ? "font-medium text-slate-700 dark:text-slate-200"
                                    : "font-semibold text-slate-950 dark:text-white"
                                    }`}
                                >
                                  {m.subject || "(No subject)"}
                                </div>
                                <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {m.snippet}
                                </div>
                              </div>
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Reading Pane */}
              <main className="min-h-0 overflow-y-auto bg-slate-50 p-5 dark:bg-slate-950">
                {activeFolder?.name === "Drafts" && selectedDraft ? (
                  <div className="space-y-4 rounded-[5px] border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="rounded-[4px] border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                            Draft v{selectedDraft.version}
                          </span>
                          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                            {selectedDraft.subject || "(No subject)"}
                          </h2>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                          <span>To: {selectedDraft.to_addrs || "(none)"}</span>
                          {selectedDraft.cc_addrs && <span>Cc: {selectedDraft.cc_addrs}</span>}
                          {selectedDraft.bcc_addrs && <span>Bcc: {selectedDraft.bcc_addrs}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          data-card-btn="true"
                          onClick={() => openDraftInCompose(selectedDraft)}
                          className="inline-flex !h-8 !min-h-0 items-center gap-1.5 !rounded-[5px] bg-[#06122E] px-3 font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Resume &amp; Send
                        </button>
                        <button
                          type="button"
                          data-card-btn="true"
                          onClick={async () => {
                            await fetch(`/api/v1/mail/drafts/${selectedDraft.id}`, {
                              method: "DELETE",
                            });
                            setSelectedDraft(null);
                            await loadDrafts();
                          }}
                          className="!h-8 !min-h-0 !rounded-[5px] border border-rose-200 px-3 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/40"
                        >
                          Delete Draft
                        </button>
                      </div>
                    </div>
                    <div className="min-h-[160px] whitespace-pre-wrap rounded-[5px] border border-slate-100 bg-slate-50/50 p-4 text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-200">
                      {selectedDraft.text_body || "(Empty draft message)"}
                    </div>
                  </div>
                ) : !selectedMsg ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
                    <Mail className="h-8 w-8 text-slate-300 dark:text-slate-700" />
                    <span>Select a message to read</span>
                  </div>
                ) : (
                  <div className="space-y-4 rounded-[5px] border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="space-y-2.5 border-b border-slate-100 pb-4 dark:border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <h2 className="truncate text-base font-semibold text-slate-900 dark:text-white">
                            {selectedMsg.subject || "(No subject)"}
                          </h2>
                          {(() => {
                            const me = mailboxEmail.toLowerCase();
                            const toStr = (selectedBody?.to_addrs || selectedMsg.to_addrs || "").toLowerCase();
                            const ccStr = (selectedBody?.cc_addrs || selectedMsg.cc_addrs || "").toLowerCase();
                            const isCc = ccStr.split(",").some((s) => s.trim() === me) && !toStr.split(",").some((s) => s.trim() === me);
                            if (!isCc) return null;
                            return (
                              <span className="rounded-[4px] border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                                CC&apos;d to you
                              </span>
                            );
                          })()}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {(() => {
                            const meLower = mailboxEmail.trim().toLowerCase();
                            const fromLower = selectedMsg.from_addr.trim().toLowerCase();
                            const isSentByMe =
                              activeFolder?.name === "Sent" || fromLower === meLower;
                            const rawTo = (selectedBody?.to_addrs || selectedMsg.to_addrs || "")
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const rawCc = (selectedBody?.cc_addrs || selectedMsg.cc_addrs || "")
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean);

                            const replyTargets = isSentByMe
                              ? (() => {
                                  const nonMeTo = rawTo.filter((s) => s.toLowerCase() !== meLower);
                                  if (nonMeTo.length > 0) return nonMeTo;
                                  const nonMeCc = rawCc.filter((s) => s.toLowerCase() !== meLower);
                                  if (nonMeCc.length > 0) return nonMeCc;
                                  return rawTo.length > 0 ? rawTo : [selectedMsg.from_addr];
                                })()
                              : [selectedMsg.from_addr];

                            const otherTo = rawTo.filter(
                              (s) =>
                                s.toLowerCase() !== meLower &&
                                (isSentByMe || s.toLowerCase() !== fromLower)
                            );
                            const otherCc = rawCc.filter(
                              (s) =>
                                s.toLowerCase() !== meLower &&
                                (isSentByMe || s.toLowerCase() !== fromLower)
                            );
                            const showReplyAll = isSentByMe
                              ? otherTo.length + otherCc.length > 1
                              : otherTo.length + otherCc.length >= 1;
                            const replyTimestamp = formatLocalDateTime(selectedMsg.received_at);

                            return (
                              <>
                                <button
                                  type="button"
                                  data-card-btn="true"
                                  onClick={() => {
                                    setComposeForm({
                                      to: replyTargets.join(", "),
                                      cc: "",
                                      bcc: "",
                                      subject: selectedMsg.subject.startsWith("Re:")
                                        ? selectedMsg.subject
                                        : `Re: ${selectedMsg.subject}`,
                                      text_body: `${sigBlock}\n\n--- On ${replyTimestamp}, ${selectedMsg.from_addr} wrote ---\n${selectedBody?.text_body || selectedMsg.snippet}`,
                                      in_reply_to: selectedMsg.id,
                                    });
                                    setShowCc(false);
                                    setShowBcc(false);
                                    setComposeFiles([]);
                                    setComposeOpen(true);
                                  }}
                                  className="inline-flex !h-8 !min-h-0 items-center gap-1.5 !rounded-[5px] border border-slate-200 bg-white px-2.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                >
                                  <Reply className="h-3.5 w-3.5" />
                                  Reply
                                </button>
                                {showReplyAll && (
                                  <button
                                    type="button"
                                    data-card-btn="true"
                                    onClick={() => {
                                      const allTo = isSentByMe
                                        ? Array.from(new Set(otherTo))
                                        : Array.from(new Set([selectedMsg.from_addr, ...otherTo]));
                                      setComposeForm({
                                        to: allTo.join(", "),
                                        cc: otherCc.join(", "),
                                        bcc: "",
                                        subject: selectedMsg.subject.startsWith("Re:")
                                          ? selectedMsg.subject
                                          : `Re: ${selectedMsg.subject}`,
                                        text_body: `${sigBlock}\n\n--- On ${replyTimestamp}, ${selectedMsg.from_addr} wrote ---\n${selectedBody?.text_body || selectedMsg.snippet}`,
                                        in_reply_to: selectedMsg.id,
                                      });
                                      setShowCc(otherCc.length > 0);
                                      setShowBcc(false);
                                      setComposeFiles([]);
                                      setComposeOpen(true);
                                    }}
                                    className="inline-flex !h-8 !min-h-0 items-center gap-1.5 !rounded-[5px] border border-slate-200 bg-white px-2.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <Reply className="h-3.5 w-3.5" />
                                    Reply All
                                  </button>
                                )}
                              </>
                            );
                          })()}
                          <button
                            type="button"
                            data-card-btn="true"
                            onClick={() => {
                              const fwdDate = formatLocalDateTime(selectedMsg.received_at);
                              const fwdTo =
                                selectedBody?.to_addrs || selectedMsg.to_addrs || mailboxEmail;
                              setComposeForm({
                                to: "",
                                cc: "",
                                bcc: "",
                                subject: selectedMsg.subject.startsWith("Fwd:")
                                  ? selectedMsg.subject
                                  : `Fwd: ${selectedMsg.subject}`,
                                text_body: `\n\n--- Forwarded message ---\nFrom: ${selectedMsg.from_addr}\nDate: ${fwdDate}\nTo: ${fwdTo}\nSubject: ${selectedMsg.subject}\n\n${selectedBody?.text_body || selectedMsg.snippet}${sigBlock}`,
                                in_reply_to: "",
                              });
                              setShowCc(false);
                              setShowBcc(false);
                              setComposeFiles([]);
                              setComposeOpen(true);
                            }}
                            className="inline-flex !h-8 !min-h-0 items-center gap-1.5 !rounded-[5px] border border-slate-200 bg-white px-2.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <Forward className="h-3.5 w-3.5" />
                            Forward
                          </button>
                          <button
                            type="button"
                            data-card-btn="true"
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
                            className="!h-8 !min-h-0 !rounded-[5px] border border-cyan-200 bg-cyan-50 px-2.5 font-semibold text-[#0891b2] hover:bg-cyan-100 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-[#67F5FF]"
                          >
                            + Create Task
                          </button>
                          {(allowRemoteImages ||
                            /<img\b[^>]*\bsrc\s*=\s*["']?https?:\/\//i.test(
                              selectedBody?.html_body ?? ""
                            )) && (
                            <button
                              type="button"
                              data-card-btn="true"
                              onClick={() => setAllowRemoteImages((v) => !v)}
                              className="!h-8 !min-h-0 !rounded-[5px] border border-slate-200 px-2.5 dark:border-slate-700"
                            >
                              {allowRemoteImages ? "Hide Remote Images" : "Load Remote Images"}
                            </button>
                          )}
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
                            type="button"
                            data-card-btn="true"
                            onClick={async () => {
                              await fetch(`/api/v1/mail/messages/${selectedMsg.id}`, {
                                method: "DELETE",
                              });
                              setSelectedMsg(null);
                              setSelectedBody(null);
                              await loadMessages();
                              await loadFolders();
                            }}
                            className="!h-8 !min-h-0 !rounded-[5px] border border-rose-200 px-2.5 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/40"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <SenderAvatar
                            email={selectedMsg.from_addr}
                            messageId={selectedMsg.id}
                            version={selectedMsg.avatar_v || avatarVersion}
                            size="md"
                          />
                          <span>
                            From:{" "}
                            <strong className="font-medium text-slate-700 dark:text-slate-300">
                              {selectedMsg.from_addr}
                            </strong>
                          </span>
                          {(selectedBody?.to_addrs || selectedMsg.to_addrs || mailboxEmail) && (
                            <span>
                              To:{" "}
                              <strong className="font-medium text-slate-700 dark:text-slate-300">
                                {selectedBody?.to_addrs || selectedMsg.to_addrs || mailboxEmail}
                              </strong>
                            </span>
                          )}
                          {(selectedBody?.cc_addrs || selectedMsg.cc_addrs) && (
                            <span className="inline-flex flex-wrap items-center gap-1 rounded-[4px] border border-amber-200 bg-amber-50/70 px-2 py-0.5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                              <span className="font-bold">Cc:</span>
                              {(selectedBody?.cc_addrs || selectedMsg.cc_addrs || "")
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean)
                                .map((addr, idx, arr) => (
                                  <strong
                                    key={`${addr}-${idx}`}
                                    className={
                                      addr.toLowerCase() === mailboxEmail.toLowerCase()
                                        ? "font-bold underline decoration-amber-400"
                                        : "font-medium"
                                    }
                                  >
                                    {addr}
                                    {idx < arr.length - 1 ? "," : ""}
                                  </strong>
                                ))}
                            </span>
                          )}
                        </div>
                        {selectedMsg.received_at && (
                          <span className="text-[11px] text-slate-400">
                            {formatLocalDateTime(selectedMsg.received_at)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Conversation Thread Tree or Single Message Preview */}
                    {threadMessages.length > 1 ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          <span>Conversation Thread ({threadMessages.length} messages)</span>
                          <button
                            type="button"
                            data-card-btn="true"
                            onClick={() => {
                              const allOpen = threadMessages.every((tm) => expandedThreadIds[tm.id]);
                              const next: Record<string, boolean> = {};
                              threadMessages.forEach((tm, idx) => {
                                next[tm.id] = allOpen ? idx === threadMessages.length - 1 : true;
                              });
                              setExpandedThreadIds(next);
                            }}
                            className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                          >
                            {threadMessages.every((tm) => expandedThreadIds[tm.id])
                              ? "Collapse Older"
                              : "Expand All"}
                          </button>
                        </div>

                        <div className="relative ml-3 space-y-3 border-l-2 border-cyan-500/35 pl-5">
                          {threadMessages.map((tm, idx) => {
                            const isOpen = expandedThreadIds[tm.id] ?? idx === threadMessages.length - 1;
                            const isCurrent = tm.id === selectedMsg.id;
                            const parts = splitQuotedReply(tm.text_body || tm.snippet || "");
                            const showQuoted = Boolean(showQuotedIds[tm.id]);
                            return (
                              <div
                                key={tm.id}
                                className={`relative rounded-[5px] border transition ${isCurrent
                                  ? "border-cyan-300 bg-white shadow-xs dark:border-cyan-500/40 dark:bg-slate-900"
                                  : "border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/60"
                                  }`}
                              >
                                {/* Tree Node Dot */}
                                <span
                                  className={`absolute -left-[27px] top-4 h-2.5 w-2.5 rounded-full ring-4 ring-white dark:ring-slate-900 ${isCurrent ? "bg-cyan-500" : "bg-slate-300 dark:bg-slate-600"
                                    }`}
                                />
                                <button
                                  type="button"
                                  data-card-btn="true"
                                  onClick={() =>
                                    setExpandedThreadIds((prev) => ({
                                      ...prev,
                                      [tm.id]: !isOpen,
                                    }))
                                  }
                                  className="flex w-full items-center justify-between gap-3 !rounded-[5px] px-4 py-2.5 text-left"
                                >
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <SenderAvatar
                                      email={tm.from_addr}
                                      messageId={tm.id}
                                      version={avatarVersion}
                                      size="sm"
                                    />
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-2 text-xs">
                                        <span className="truncate font-semibold text-slate-900 dark:text-white">
                                          {tm.from_addr}
                                        </span>
                                        <span className="rounded-[4px] bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                          {tm.folder_name || "Mail"}
                                        </span>
                                        {tm.to_addrs && (
                                          <span className="truncate text-[11px] text-slate-500">
                                            → {tm.to_addrs}
                                          </span>
                                        )}
                                      </div>
                                      {!isOpen && (
                                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                          {parts.mainText || tm.snippet}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <span className="shrink-0 text-[11px] text-slate-400">
                                    {tm.received_at ? formatLocalDateTime(tm.received_at) : ""}
                                  </span>
                                </button>

                                {isOpen && (
                                  <div className="border-t border-slate-100 px-4 py-3 text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:text-slate-200">
                                    {tm.html_body ? (
                                      <iframe
                                        title={`Thread message ${idx + 1}`}
                                        sandbox=""
                                        srcDoc={sanitizeEmailHtml(tm.html_body, { allowRemoteImages })}
                                        className="h-56 w-full rounded-[5px] border border-slate-100 bg-white dark:border-slate-800"
                                      />
                                    ) : (
                                      <div className="whitespace-pre-wrap">
                                        {parts.mainText || tm.snippet}
                                      </div>
                                    )}
                                    {parts.quotedText && (
                                      <div className="mt-2.5">
                                        <button
                                          type="button"
                                          data-card-btn="true"
                                          onClick={() =>
                                            setShowQuotedIds((prev) => ({
                                              ...prev,
                                              [tm.id]: !showQuoted,
                                            }))
                                          }
                                          className="!h-6 !min-h-0 !rounded-[4px] border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                                        >
                                          {showQuoted ? "Hide quoted text" : "••• Show quoted text"}
                                        </button>
                                        {showQuoted && (
                                          <div className="mt-2 border-l-2 border-slate-200 pl-3 text-[11px] text-slate-500 whitespace-pre-wrap dark:border-slate-700 dark:text-slate-400">
                                            {parts.quotedHeader && (
                                              <div className="mb-1 font-medium text-slate-600 dark:text-slate-300">
                                                {parts.quotedHeader}
                                              </div>
                                            )}
                                            {parts.quotedText}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : selectedBody?.html_body ? (
                      <iframe
                        title="Email Content"
                        sandbox=""
                        srcDoc={sanitizeEmailHtml(selectedBody.html_body, {
                          allowRemoteImages,
                        })}
                        className="h-72 w-full rounded-[5px] border border-slate-100 bg-white dark:border-slate-800"
                      />
                    ) : (
                      (() => {
                        const parts = splitQuotedReply(
                          selectedBody?.text_body || selectedMsg.snippet || ""
                        );
                        return (
                          <div className="space-y-3 rounded-[5px] border border-slate-100 bg-white p-4 text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                            <div className="whitespace-pre-wrap">{parts.mainText}</div>
                            {parts.quotedText && (
                              <div className="relative ml-2 border-l-2 border-cyan-500/35 pl-4 pt-1">
                                <span className="absolute -left-[5px] top-2 h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                                {parts.quotedHeader && (
                                  <div className="mb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                    {parts.quotedHeader}
                                  </div>
                                )}
                                <div className="rounded-[5px] border border-slate-100 bg-slate-50/70 p-3 text-[11px] text-slate-600 whitespace-pre-wrap dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                                  {parts.quotedText}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    )}

                    {attachments.length > 0 && (
                      <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                          <Paperclip className="h-3.5 w-3.5" />
                          Attachments ({attachments.length})
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {attachments.map((att) => (
                            <div
                              key={att.id}
                              className="inline-flex items-center overflow-hidden rounded-[5px] border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                            >
                              <button
                                type="button"
                                data-card-btn="true"
                                onClick={() => setPreviewAttachment(att)}
                                className="inline-flex !h-8 !min-h-0 items-center gap-2 !rounded-none px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700/60"
                              >
                                <Eye className="h-3.5 w-3.5 text-cyan-600 dark:text-[#67F5FF]" />
                                <span>{att.filename}</span>
                                <span className="text-[11px] text-slate-400">
                                  ({att.size_bytes >= 1024 * 1024
                                    ? `${(att.size_bytes / (1024 * 1024)).toFixed(1)} MB`
                                    : `${Math.max(1, Math.round(att.size_bytes / 1024))} KB`})
                                </span>
                              </button>
                              <button
                                type="button"
                                data-icon-btn="true"
                                onClick={() => downloadAttachment(att)}
                                title={`Download ${att.filename}`}
                                className="!h-8 !w-8 !min-h-0 !rounded-none border-l border-slate-200 px-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-700/60 dark:hover:text-white"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </main>
            </div>
          )}

          {/* Attachment Preview Modal */}
          {previewAttachment && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]">
              <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-[5px] border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {previewAttachment.filename}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {previewAttachment.content_type} ·{" "}
                      {previewAttachment.size_bytes >= 1024 * 1024
                        ? `${(previewAttachment.size_bytes / (1024 * 1024)).toFixed(1)} MB`
                        : `${Math.max(1, Math.round(previewAttachment.size_bytes / 1024))} KB`}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      data-card-btn="true"
                      onClick={() => downloadAttachment(previewAttachment)}
                      className="inline-flex !h-8 !min-h-0 items-center gap-1.5 !rounded-[5px] bg-[#06122E] px-3 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                    <button
                      type="button"
                      data-icon-btn="true"
                      onClick={() => setPreviewAttachment(null)}
                      className="!h-8 !w-8 !min-h-0 !rounded-[5px] border border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <X className="h-4 w-4 text-slate-500" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
                  {previewAttachment.content_type.startsWith("image/") &&
                    previewAttachment.content_type !== "image/svg+xml" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/api/v1/mail/attachments/${previewAttachment.id}?inline=1`}
                      alt={previewAttachment.filename}
                      className="max-h-[75vh] max-w-full rounded-[5px] object-contain shadow"
                    />
                  ) : previewAttachment.content_type === "application/pdf" ? (
                    <iframe
                      title={previewAttachment.filename}
                      src={`/api/v1/mail/attachments/${previewAttachment.id}?inline=1`}
                      className="h-[75vh] w-full rounded-[5px] border border-slate-200 bg-white dark:border-slate-800"
                    />
                  ) : previewAttachment.content_type.startsWith("video/") ? (
                    <video
                      controls
                      src={`/api/v1/mail/attachments/${previewAttachment.id}?inline=1`}
                      className="max-h-[75vh] max-w-full rounded-[5px] bg-black"
                    />
                  ) : previewAttachment.content_type.startsWith("audio/") ? (
                    <audio
                      controls
                      src={`/api/v1/mail/attachments/${previewAttachment.id}?inline=1`}
                      className="w-full max-w-md"
                    />
                  ) : previewAttachment.content_type === "text/plain" ||
                    previewAttachment.content_type === "text/csv" ||
                    previewAttachment.content_type === "application/json" ? (
                    <iframe
                      title={previewAttachment.filename}
                      src={`/api/v1/mail/attachments/${previewAttachment.id}?inline=1`}
                      className="h-[70vh] w-full rounded-[5px] border border-slate-200 bg-white dark:border-slate-800"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-3 py-12 text-center text-xs text-slate-500">
                      <Paperclip className="h-10 w-10 text-slate-400" />
                      <p>Preview is not available for {previewAttachment.content_type}.</p>
                      <button
                        type="button"
                        data-card-btn="true"
                        onClick={() => downloadAttachment(previewAttachment)}
                        className="inline-flex !h-9 !min-h-0 items-center gap-1.5 !rounded-[5px] bg-[#06122E] px-4 font-semibold text-[#67F5FF]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download File
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Compose Modal */}
          {composeOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="w-full max-w-xl rounded-[5px] border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                  <div>
                    <h2 className="text-sm font-semibold">Compose Message</h2>
                    <p className="text-[11px] text-slate-500">
                      Local mailboxes deliver immediately to INBOX; external domains queue via SMTP.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-icon-btn="true"
                    onClick={async () => {
                      await saveDraftNow(false);
                      setComposeOpen(false);
                    }}
                    title="Save draft & close"
                    className="!h-7 !w-7 !min-h-0 !rounded-[5px] hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4 text-slate-400" />
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSending(true);
                    try {
                      const fd = new FormData();
                      fd.append("to", composeForm.to);
                      fd.append("cc", composeForm.cc);
                      fd.append("bcc", composeForm.bcc);
                      fd.append("subject", composeForm.subject);
                      fd.append("text_body", composeForm.text_body);
                      if (composeForm.in_reply_to) {
                        fd.append("in_reply_to", composeForm.in_reply_to);
                      }
                      for (const f of composeFiles) {
                        fd.append("files", f);
                      }
                      const idempotencyKey =
                        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                          ? crypto.randomUUID()
                          : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
                      const res = await fetch("/api/v1/mail/send", {
                        method: "POST",
                        headers: {
                          "Idempotency-Key": idempotencyKey,
                        },
                        body: fd,
                      });
                      const data = await res.json();
                      if (data.success) {
                        if (draftState?.id) {
                          await fetch(`/api/v1/mail/drafts/${draftState.id}`, {
                            method: "DELETE",
                          }).catch(() => { });
                          setDraftState(null);
                          setSelectedDraft(null);
                          await loadDrafts();
                        }
                        setComposeOpen(false);
                        setComposeForm({ to: "", cc: "", bcc: "", subject: "", text_body: "", in_reply_to: "" });
                        setShowCc(false);
                        setShowBcc(false);
                        setComposeFiles([]);
                        const {
                          local_delivered,
                          queued_external,
                          trace_id,
                          attachments_count,
                          delivery_engine,
                        } = data.data;
                        const parts: string[] = [];
                        if (local_delivered > 0) parts.push(`Delivered to ${local_delivered} local INBOX`);
                        if (queued_external > 0) parts.push(`Queued ${queued_external} outbound`);
                        if (attachments_count > 0) parts.push(`${attachments_count} attachment(s)`);
                        const engineTag =
                          delivery_engine === "nextjs-fallback"
                            ? "DEV FALLBACK: nextjs-fallback"
                            : `via Rust engine (${delivery_engine ?? "rust"})`;
                        setStatusMsg(`${parts.join(" · ") || "Sent"} · ${engineTag} (trace ${trace_id})`);
                        await loadFolders();
                        await loadMessages();
                      } else {
                        setStatusMsg(data.error?.message ?? "Send failed.");
                      }
                    } finally {
                      setSending(false);
                    }
                  }}
                  className="mt-4 space-y-3 text-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <EmailTagInput
                          label="To"
                          required
                          value={composeForm.to}
                          onChange={(next) => setComposeForm({ ...composeForm, to: next })}
                          placeholder="Type email and press Enter (e.g. user@pingdart.local)"
                          suggestions={recipientSuggestions}
                          avatarVersion={avatarVersion}
                        />
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          data-card-btn="true"
                          onClick={() => setShowCc((v) => !v)}
                          className={`!h-8 !min-h-0 !rounded-[5px] border px-2.5 text-[11px] font-semibold transition ${showCc
                            ? "border-cyan-300 bg-cyan-50 text-[#0891b2] dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-[#67F5FF]"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            }`}
                        >
                          {showCc ? "CC" : "+ CC"}
                        </button>
                        <button
                          type="button"
                          data-card-btn="true"
                          onClick={() => setShowBcc((v) => !v)}
                          className={`!h-8 !min-h-0 !rounded-[5px] border px-2.5 text-[11px] font-semibold transition ${showBcc
                            ? "border-cyan-300 bg-cyan-50 text-[#0891b2] dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-[#67F5FF]"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            }`}
                        >
                          {showBcc ? "BCC" : "+ BCC"}
                        </button>
                      </div>
                    </div>
                    {showCc && (
                      <EmailTagInput
                        label="CC"
                        value={composeForm.cc}
                        onChange={(next) => setComposeForm({ ...composeForm, cc: next })}
                        placeholder="Optional CC (press Enter for multiple)"
                        suggestions={recipientSuggestions}
                        avatarVersion={avatarVersion}
                      />
                    )}
                    {showBcc && (
                      <EmailTagInput
                        label="BCC"
                        value={composeForm.bcc}
                        onChange={(next) => setComposeForm({ ...composeForm, bcc: next })}
                        placeholder="Optional BCC (press Enter for multiple)"
                        suggestions={recipientSuggestions}
                        avatarVersion={avatarVersion}
                      />
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    value={composeForm.subject}
                    onChange={(e) => setComposeForm({ ...composeForm, subject: e.target.value })}
                    placeholder="Subject"
                    className="w-full rounded-[5px] border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <textarea
                    rows={7}
                    value={composeForm.text_body}
                    onChange={(e) => setComposeForm({ ...composeForm, text_body: e.target.value })}
                    placeholder="Write your message..."
                    className="w-full rounded-[5px] border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                  />

                  {/* File Attachments Picker */}
                  <div className="space-y-2 rounded-[5px] border border-dashed border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-700 dark:bg-slate-800/40">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        <Paperclip className="h-3.5 w-3.5" />
                        <span>Attach Files</span>
                        <input
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            const selected = Array.from(e.target.files ?? []);
                            if (selected.length > 0) {
                              setComposeFiles((prev) => [...prev, ...selected]);
                            }
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <span className="text-[11px] text-slate-400">
                        Max 25 MB total · {composeFiles.length} file(s) attached
                      </span>
                    </div>
                    {composeFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {composeFiles.map((file, idx) => (
                          <span
                            key={`${file.name}-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <Paperclip className="h-3 w-3 text-slate-400" />
                            <span className="max-w-[160px] truncate">{file.name}</span>
                            <span className="text-slate-400">
                              ({Math.max(1, Math.round(file.size / 1024))} KB)
                            </span>
                            <button
                              type="button"
                              data-icon-btn="true"
                              onClick={() =>
                                setComposeFiles((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="!h-4 !w-4 !min-h-0 !rounded-[3px] text-slate-400 hover:text-rose-500"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-card-btn="true"
                        onClick={() => saveDraftNow(false)}
                        className="!h-9 !min-h-0 !rounded-[5px] border border-slate-200 px-3 font-medium dark:border-slate-700"
                      >
                        Save Draft
                      </button>
                      <button
                        type="button"
                        data-card-btn="true"
                        onClick={() => discardCompose()}
                        className="inline-flex !h-9 !min-h-0 items-center gap-1.5 !rounded-[5px] border border-rose-200 px-3 font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Discard
                      </button>
                    </div>
                    <button
                      type="submit"
                      data-card-btn="true"
                      disabled={sending}
                      className="inline-flex !h-9 !min-h-0 items-center gap-1.5 !rounded-[5px] bg-[#06122E] px-5 font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-60 dark:bg-[#67F5FF] dark:text-[#06122E]"
                    >
                      {sending ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Sending...
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5" />
                          Send Message
                        </>
                      )}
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
                      { key: "mail", label: "Mail", desc: "Inbox & SMTP", Icon: Mail },
                      { key: "contacts", label: "Contacts", desc: "Directory & CSV", Icon: Users },
                      { key: "calendar", label: "Calendar", desc: "Events & ICS", Icon: Calendar },
                      { key: "tasks", label: "Tasks", desc: "Kanban & Lists", Icon: CheckSquare },
                      { key: "drive", label: "Drive", desc: "Files & Shares", Icon: FolderOpen },
                      { key: "notifications", label: "Alerts", desc: "Notifications", Icon: Bell },
                    ] as const
                  ).map(({ key, label, desc, Icon }) => (
                    <button
                      key={key}
                      type="button"
                      data-card-btn
                      onClick={() => {
                        navigateSubView(key);
                        setAppsDrawerOpen(false);
                      }}
                      className={`group flex flex-col gap-2 !rounded-[5px] border p-3 text-left transition ${subView === key
                        ? "border-[#0891b2] bg-cyan-50/50 dark:border-[#67F5FF] dark:bg-cyan-500/10"
                        : "border-slate-200 bg-slate-50/70 hover:border-[#0891b2] hover:bg-white dark:border-white/10 dark:bg-[#0b1d29] dark:hover:border-[#67F5FF]"
                        }`}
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
                    </button>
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
