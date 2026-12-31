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
  Trash2,
  Upload,
  User,
  Camera,
} from "lucide-react";
import { formatLocalDateTime } from "@/lib/date-utils";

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
  onProfileUpdated,
  initialTab = "profile",
}: {
  mailboxEmail: string;
  onBackToMail?: () => void;
  onProfileUpdated?: () => void;
  initialTab?: "profile" | "backup" | "migrate" | "security";
}) {
  const [tab, setTab] = useState<"profile" | "backup" | "migrate" | "security">(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);

  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    current_password: "",
    new_password: "",
    confirm_password: "",
  });
  const [savingPassword, setSavingPassword] = useState(false);

  const [prefs, setPrefs] = useState({
    signature_html: "",
    default_reply_mode: "reply" as "reply" | "reply_all",
    block_remote_images: true,
    theme: "system" as "system" | "light" | "dark",
  });

  const [providers, setProviders] = useState<MigrationProvider[]>([]);
  const [sessions, setSessions] = useState<
    {
      id: string;
      created_at: string;
      expires_at: string;
      last_active_at?: string | null;
      user_agent?: string | null;
      ip_address?: string | null;
      is_current?: boolean;
    }[]
  >([]);

  const [selectedProvider, setSelectedProvider] = useState("godaddy");
  const [imapForm, setImapForm] = useState({
    host: "imap.secureserver.net",
    port: 993,
    tls: true,
    username: "",
    password: "",
  });
  const [migrating, setMigrating] = useState(false);

  const [importSource, setImportSource] = useState("auto");
  const [importOptions, setImportOptions] = useState({
    preserve_folders: true,
    import_attachments: true,
    import_contacts: true,
    preserve_timestamps: true,
    skip_duplicates: true,
    import_flags: true,
  });
  const [importPreview, setImportPreview] = useState<{
    job_id: string;
    filename: string;
    format_label: string;
    supported_for_direct_import: boolean;
    warning?: string;
    folders: { name: string; count: number }[];
    total_messages: number;
    attachments_count: number;
    contacts_count: number;
  } | null>(null);
  const [importReport, setImportReport] = useState<{
    imported_count: number;
    duplicate_count: number;
    skipped_count: number;
    failed_count: number;
    attachments_count: number;
  } | null>(null);
  const [importingFile, setImportingFile] = useState(false);

  const handleStageImportFile = async (file: File) => {
    setError(null);
    setStatus(null);
    setImportReport(null);
    setImportingFile(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("source_type", importSource);
      const res = await fetch("/api/v1/mail/import", { method: "POST", body: fd }).then((r) =>
        r.json()
      );
      if (res?.success) {
        setImportPreview({
          job_id: res.data.job_id,
          filename: res.data.filename,
          ...res.data.preview,
        });
      } else {
        setError(res?.error?.message ?? "Could not inspect backup file.");
      }
    } finally {
      setImportingFile(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const [prefRes, migRes, profRes] = await Promise.all([
        fetch("/api/v1/mail/settings").then((r) => r.json()).catch(() => null),
        fetch("/api/v1/mail/migrate").then((r) => r.json()).catch(() => null),
        fetch("/api/v1/mail/profile").then((r) => r.json()).catch(() => null),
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
      if (profRes?.success) {
        setDisplayName(String(profRes.data.profile.display_name ?? ""));
        setAvatarUrl(profRes.data.profile.avatar_url ?? null);
      }
    } finally {
      setLoadingProfile(false);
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
    <div className="mx-auto max-w-6xl space-y-6 p-6">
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
            ["profile", "Profile & Preferences", User],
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
            className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold transition ${tab === k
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
        <div className="space-y-6">
          {/* Profile & Display Picture (DP) */}
          <div className="grid gap-6 lg:grid-cols-2">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setStatus(null);
                setSavingProfile(true);
                try {
                  const res = await fetch("/api/v1/mail/profile", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ display_name: displayName }),
                  }).then((r) => r.json());
                  if (res?.success) {
                    setStatus("Profile updated.");
                    onProfileUpdated?.();
                  } else {
                    setError(res?.error?.message ?? "Failed to update profile.");
                  }
                } finally {
                  setSavingProfile(false);
                }
              }}
              className="space-y-4 rounded-[5px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-white/10">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    User Profile &amp; Display Picture
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Update your profile photo and display name.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                {loadingProfile ? (
                  <>
                    <div className="h-16 w-16 shrink-0 animate-pulse rounded-full bg-slate-200 dark:bg-slate-700" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-36 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
                      <div className="h-3 w-48 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                    </div>
                  </>
                ) : (
                  <>
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-[#06122E] text-base font-bold text-[#67F5FF] dark:border-white/10">
                  {avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarUrl}
                      alt={displayName || mailboxEmail}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    (displayName || mailboxEmail).slice(0, 2).toUpperCase()
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[5px] border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200">
                    <Camera className="h-3.5 w-3.5" />
                    <span>{uploadingAvatar ? "Uploading..." : "Change Photo"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      disabled={uploadingAvatar}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        setError(null);
                        setStatus(null);
                        setUploadingAvatar(true);
                        try {
                          const fd = new FormData();
                          fd.append("avatar", file);
                          const res = await fetch("/api/v1/mail/profile/avatar", {
                            method: "POST",
                            body: fd,
                          }).then((r) => r.json());
                          if (res?.success) {
                            setAvatarUrl(res.data.avatar_url);
                            setStatus("Profile picture updated.");
                            onProfileUpdated?.();
                          } else {
                            setError(res?.error?.message ?? "Failed to upload photo.");
                          }
                        } finally {
                          setUploadingAvatar(false);
                        }
                      }}
                    />
                  </label>
                  {avatarUrl && (
                    <button
                      type="button"
                      data-card-btn="true"
                      onClick={async () => {
                        setError(null);
                        setStatus(null);
                        const res = await fetch("/api/v1/mail/profile/avatar", {
                          method: "DELETE",
                        }).then((r) => r.json());
                        if (res?.success) {
                          setAvatarUrl(null);
                          setStatus("Profile picture removed.");
                          onProfileUpdated?.();
                        } else {
                          setError(res?.error?.message ?? "Failed to remove photo.");
                        }
                      }}
                      className="inline-flex !h-8 !min-h-0 items-center gap-1.5 !rounded-[5px] border border-rose-200 px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
                  </>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">
                    Display Name
                  </label>
                  {loadingProfile ? (
                    <div className="h-8 w-full animate-pulse rounded-[5px] bg-slate-200 dark:bg-slate-700" />
                  ) : (
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your Name"
                      className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">
                    Email Address
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={mailboxEmail}
                    className="w-full rounded-[5px] border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-500 dark:border-white/10 dark:bg-[#06131c]/60 dark:text-slate-400"
                  />
                </div>
              </div>

              <button
                type="submit"
                data-card-btn="true"
                disabled={savingProfile}
                className="!h-9 !min-h-0 !rounded-[5px] bg-[#06122E] px-5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-60"
              >
                {savingProfile ? "Saving..." : "Update Profile"}
              </button>
            </form>

            {/* Change Password */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setStatus(null);
                if (passwordForm.new_password !== passwordForm.confirm_password) {
                  setError("New password and confirmation do not match.");
                  return;
                }
                setSavingPassword(true);
                try {
                  const res = await fetch("/api/v1/mail/profile/password", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      current_password: passwordForm.current_password,
                      new_password: passwordForm.new_password,
                    }),
                  }).then((r) => r.json());
                  if (res?.success) {
                    setPasswordForm({
                      current_password: "",
                      new_password: "",
                      confirm_password: "",
                    });
                    setStatus("Password updated successfully.");
                  } else {
                    setError(res?.error?.message ?? "Failed to update password.");
                  }
                } finally {
                  setSavingPassword(false);
                }
              }}
              className="space-y-4 rounded-[5px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-white/10">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Change Password
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Update your mailbox login password (minimum 8 characters).
                  </p>
                </div>
                <KeyRound className="h-4 w-4 text-slate-400" />
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">
                    Current Password
                  </label>
                  <input
                    type="password"
                    required
                    value={passwordForm.current_password}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, current_password: e.target.value })
                    }
                    placeholder="Enter current password"
                    className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">
                      New Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={passwordForm.new_password}
                      onChange={(e) =>
                        setPasswordForm({ ...passwordForm, new_password: e.target.value })
                      }
                      placeholder="Min 8 characters"
                      className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">
                      Confirm New Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={passwordForm.confirm_password}
                      onChange={(e) =>
                        setPasswordForm({ ...passwordForm, confirm_password: e.target.value })
                      }
                      placeholder="Re-enter new password"
                      className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                data-card-btn="true"
                disabled={savingPassword}
                className="!h-9 !min-h-0 !rounded-[5px] bg-[#06122E] px-5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-60"
              >
                {savingPassword ? "Updating..." : "Change Password"}
              </button>
            </form>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              const res = await fetch("/api/v1/mail/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(prefs),
              }).then((r) => r.json());
              if (res?.success) {
                setStatus("Preferences saved.");
                onProfileUpdated?.();
              } else {
                setError(res?.error?.message ?? "Failed to save preferences.");
              }
            }}
            className="space-y-4 rounded-[5px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
          >
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-200">
                Email Signature ({mailboxEmail})
              </label>
              <textarea
                rows={4}
                value={prefs.signature_html}
                onChange={(e) => setPrefs({ ...prefs, signature_html: e.target.value })}
                placeholder="Best regards,&#10;Your Name · Company"
                className="w-full rounded-[5px] border border-slate-200 bg-slate-50 p-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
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
                  className="w-full rounded-[5px] border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                >
                  <option value="reply">Reply to sender</option>
                  <option value="reply_all">Reply All</option>
                </select>
              </div>
              <label className="flex cursor-pointer items-center justify-between rounded-[5px] border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold dark:border-white/10 dark:bg-[#06131c]">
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
              data-card-btn="true"
              className="!h-9 !min-h-0 !rounded-[5px] bg-[#06122E] px-5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e]"
            >
              Save Preferences
            </button>
          </form>
        </div>
      )}

      {tab === "backup" && (
        <div className="space-y-6">
          {/* Universal Import Dropzone */}
          <div className="space-y-5 rounded-[10px] border border-slate-200 bg-white p-6 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Upload className="h-4 w-4 text-[#0891b2]" /> Import Mailbox &amp; Backup
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Import messages and attachments from other email providers or backup files.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                ["auto", "Auto Detect"],
                ["pst", "Outlook PST"],
                ["google", "Google Takeout"],
                ["thunderbird", "Thunderbird"],
                ["apple", "Apple Mail"],
                ["mbox", "Generic MBOX / EML"],
                ["pingmail", "PingMail Backup"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setImportSource(key)}
                  className={`px-3 py-1.5 text-xs font-semibold transition ${
                    importSource === key
                      ? "bg-[#06122E] text-[#67F5FF]"
                      : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) handleStageImportFile(f);
              }}
              className="flex cursor-pointer flex-col items-center justify-center rounded-[10px] border-2 border-dashed border-slate-300 bg-slate-50/70 px-6 py-8 text-center transition hover:border-[#0891b2] hover:bg-cyan-50/30 dark:border-white/15 dark:bg-[#06131c]/70 dark:hover:border-[#67F5FF]"
            >
              <Upload className="h-7 w-7 text-[#0891b2]" />
              <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
                {importingFile
                  ? "Inspecting archive & detecting format..."
                  : "Drag and drop backup files here, or click to browse"}
              </span>
              <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                PST, MBOX, EML, MSG, ZIP, TAR, GZ, Maildir and PingMail JSON
              </span>
              <input
                type="file"
                accept=".pst,.ost,.mbox,.mbx,.eml,.msg,.zip,.tar,.gz,.tgz,.json,.csv,.vcf,.vcard"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleStageImportFile(f);
                  e.target.value = "";
                }}
              />
            </label>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  ["preserve_folders", "Preserve folder structure"],
                  ["import_attachments", "Import attachments"],
                  ["import_contacts", "Import contacts"],
                  ["preserve_timestamps", "Preserve original timestamps"],
                  ["skip_duplicates", "Skip duplicates"],
                  ["import_flags", "Import email flags & read status"],
                ] as const
              ).map(([optKey, label]) => (
                <label
                  key={optKey}
                  className="flex cursor-pointer items-center gap-2 rounded-[8px] border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs font-medium text-slate-700 dark:border-white/10 dark:bg-[#06131c] dark:text-slate-200"
                >
                  <input
                    type="checkbox"
                    checked={importOptions[optKey]}
                    onChange={(e) =>
                      setImportOptions({ ...importOptions, [optKey]: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#0891b2]"
                  />
                  {label}
                </label>
              ))}
            </div>

            {importPreview && (
              <div className="space-y-3 rounded-[10px] border border-[#0891b2]/40 bg-cyan-50/40 p-4 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Preview: {importPreview.filename}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      Detected Format: <strong>{importPreview.format_label}</strong> ·{" "}
                      <strong>{importPreview.total_messages}</strong> messages ·{" "}
                      <strong>{importPreview.attachments_count}</strong> attachments
                    </div>
                  </div>
                  {importPreview.supported_for_direct_import && (
                    <button
                      type="button"
                      disabled={importingFile}
                      onClick={async () => {
                        setImportingFile(true);
                        setError(null);
                        try {
                          const res = await fetch("/api/v1/mail/import", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              job_id: importPreview.job_id,
                              options: importOptions,
                            }),
                          }).then((r) => r.json());
                          if (res?.success) {
                            setImportReport(res.data);
                            setStatus(
                              `Import completed: ${res.data.imported_count} imported, ${res.data.duplicate_count} duplicates skipped.`
                            );
                          } else {
                            setError(res?.error?.message ?? "Import failed.");
                          }
                        } finally {
                          setImportingFile(false);
                        }
                      }}
                      className="bg-[#06122E] px-5 py-2 text-xs font-semibold text-[#67F5FF]"
                    >
                      {importingFile ? "Importing..." : "Start Import"}
                    </button>
                  )}
                </div>
                {importPreview.warning && (
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    {importPreview.warning}
                  </p>
                )}
                {importPreview.folders.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {importPreview.folders.map((f) => (
                      <span
                        key={f.name}
                        className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-[#06131c] dark:text-slate-200"
                      >
                        {f.name} ({f.count})
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {importReport && (
              <div className="grid grid-cols-2 gap-3 rounded-[8px] border border-emerald-200 bg-emerald-50/70 p-4 text-xs sm:grid-cols-5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Imported</div>
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">
                    {importReport.imported_count}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Duplicates</div>
                  <div className="font-bold">{importReport.duplicate_count}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Skipped</div>
                  <div className="font-bold">{importReport.skipped_count}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Failed</div>
                  <div className="font-bold text-rose-600">{importReport.failed_count}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Attachments</div>
                  <div className="font-bold">{importReport.attachments_count}</div>
                </div>
              </div>
            )}
          </div>

          {/* Export Backup */}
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
                  className={`!rounded-[6px] border px-3 py-2 text-left text-xs font-semibold transition ${selectedProvider === p.key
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
          {sessions.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">No active sessions found.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs dark:divide-white/10">
              {sessions.map((s) => {
                const ua = s.user_agent || "Web Session";
                const deviceLabel = /Edg\//i.test(ua)
                  ? "Microsoft Edge"
                  : /Chrome\//i.test(ua)
                    ? "Google Chrome"
                    : /Firefox\//i.test(ua)
                      ? "Mozilla Firefox"
                      : /Safari\//i.test(ua)
                        ? "Safari"
                        : ua.slice(0, 40);
                const osLabel = /Mac OS X/i.test(ua)
                  ? "macOS"
                  : /Windows/i.test(ua)
                    ? "Windows"
                    : /Linux/i.test(ua)
                      ? "Linux"
                      : /iPhone|iPad/i.test(ua)
                        ? "iOS"
                        : /Android/i.test(ua)
                          ? "Android"
                          : "";
                return (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {osLabel ? `${deviceLabel} on ${osLabel}` : deviceLabel}
                        </span>
                        {s.is_current && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            Current session
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-slate-400">
                          {s.id.slice(0, 8)}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {s.ip_address && <span>IP: {s.ip_address}</span>}
                        <span>Signed in: {formatLocalDateTime(s.created_at)}</span>
                        {s.last_active_at && (
                          <span>Last active: {formatLocalDateTime(s.last_active_at)}</span>
                        )}
                        <span>Expires: {formatLocalDateTime(s.expires_at)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-card-btn="true"
                      onClick={async () => {
                        const msg = s.is_current
                          ? "Revoke your current session? You will be signed out."
                          : "Revoke this session?";
                        if (!window.confirm(msg)) return;
                        const res = await fetch(`/api/v1/mail/sessions/${s.id}`, {
                          method: "DELETE",
                        })
                          .then((r) => r.json())
                          .catch(() => null);
                        if (res?.success) {
                          setStatus("Session revoked.");
                          await load();
                        } else {
                          setError(res?.error?.message ?? "Failed to revoke session.");
                        }
                      }}
                      className="inline-flex !h-8 !min-h-0 items-center gap-1 !rounded-[5px] border border-rose-200 px-3 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
