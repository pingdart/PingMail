"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  Eye,
  File,
  FileText,
  Film,
  Folder,
  FolderOpen,
  LayoutGrid,
  Link2,
  List,
  Lock,
  MoreVertical,
  Music,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface DrivePermission {
  id: string;
  email: string;
  permission: "view" | "edit";
}

interface DriveFolder {
  id: string;
  parent_id: string | null;
  name: string;
  is_shared: boolean;
  permissions?: DrivePermission[];
}

interface DriveFile {
  id: string;
  folder_id: string | null;
  is_owner: boolean;
  name: string;
  mime_type: string;
  size_bytes: number;
  is_shared: boolean;
  is_starred: boolean;
  is_trashed: boolean;
  version: number;
  updated_at: string;
  shares: { id: string; share_token: string; has_password: boolean; expires_at: string | null }[];
  permissions?: DrivePermission[];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

interface DriveQuotaStatus {
  used_bytes: number;
  allocated_bytes: number;
  remaining_bytes: number;
  over_quota_bytes: number;
  percent_used: number;
  level: "normal" | "warning" | "critical" | "full";
  status_label: string;
  warning_message: string | null;
  can_upload: boolean;
}

export function WorkspaceDriveApp() {
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [recentFiles, setRecentFiles] = useState<DriveFile[]>([]);
  const [stats, setStats] = useState({
    total_files: 0,
    total_folders: 0,
    starred_count: 0,
    shared_links: 0,
  });
  const [usedBytes, setUsedBytes] = useState(0);
  const [quota, setQuota] = useState<DriveQuotaStatus | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [view, setView] = useState<"files" | "starred" | "shared" | "trash">("files");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [blockedMsg, setBlockedMsg] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [previewFile, setPreviewFile] = useState<DriveFile | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<"grid" | "list">("grid");
  const [shareTarget, setShareTarget] = useState<DriveFile | null>(null);
  const [folderShareTarget, setFolderShareTarget] = useState<DriveFolder | null>(null);
  const [shareMode, setShareMode] = useState<"internal" | "external">("internal");
  const [internalEmail, setInternalEmail] = useState("");
  const [internalPerm, setInternalPerm] = useState<"view" | "edit">("view");
  const [shareError, setShareError] = useState<string | null>(null);
  const [orgUsers, setOrgUsers] = useState<{ id: string; email: string; name: string }[]>([]);
  const [sharePassword, setSharePassword] = useState("");
  const [shareHours, setShareHours] = useState(168);
  const [openFolderMenu, setOpenFolderMenu] = useState<string | null>(null);
  const [openFileMenu, setOpenFileMenu] = useState<string | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ id: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const params = new URLSearchParams({ view });
      if (folderId) params.set("folder_id", folderId);
      if (query.trim()) params.set("q", query.trim());
      const resp = await fetch(`/api/v1/workspace/drive?${params.toString()}`, {
        signal: controller.signal,
      });
      const res = await resp.json().catch(() => null);
      if (resp.ok && res?.success) {
        setBlockedMsg(null);
        setFolders(res.data.folders);
        setFiles(res.data.files);
        setRecentFiles(res.data.recent_files ?? []);
        if (res.data.stats) setStats(res.data.stats);
        setUsedBytes(res.data.used_bytes);
        setQuota(res.data.quota ?? null);
        setOrgUsers(res.data.org_users ?? []);
      } else if (
        res?.error?.code === "PLAN_ENTITLEMENT_REQUIRED" ||
        res?.error?.code === "APP_DISABLED_BY_ADMIN"
      ) {
        setBlockedMsg(res.error.message);
      } else {
        setLoadError(
          res?.error?.message ?? `Failed to load Drive (HTTP ${resp.status}).`
        );
      }
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      setLoadError(
        isAbort
          ? "Drive took too long to respond. Please retry."
          : "Network error while loading Drive."
      );
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  }, [view, folderId, query]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-xs font-semibold text-slate-500 dark:text-slate-400">
        <span className="mr-2.5 h-4 w-4 animate-spin rounded-full border-2 border-[#0891b2] border-t-transparent" />
        Loading Drive...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="rounded-[12px] border border-rose-200 bg-white p-8 text-center shadow-sm dark:border-rose-500/30 dark:bg-[#0b1d29]">
          <p className="text-sm font-bold text-rose-700 dark:text-rose-300">
            Could not load PingMail Drive
          </p>
          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              load();
            }}
            className="mt-4 inline-flex items-center gap-1.5 rounded-[6px] bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (blockedMsg) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="rounded-[12px] border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[12px] bg-[#06122E] text-[#67F5FF]">
            <FolderOpen className="h-7 w-7" />
          </div>
          <span className="mt-4 inline-block rounded-full bg-cyan-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
            Basic &amp; Enterprise Feature
          </span>
          <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            Unlock PingMail Drive
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {blockedMsg}
          </p>
          <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            Administrators can activate a <strong>7-Day Free Trial</strong> or upgrade in{" "}
            <span className="font-semibold text-[#0891b2] dark:text-[#67F5FF]">
              Admin → Licensing &amp; Plans
            </span>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            PingMail Drive
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Secure cloud file storage, image/PDF preview, share links, and recycle bin ·{" "}
            {quota ? (
              <span>
                <strong>{formatBytes(quota.used_bytes)}</strong> of{" "}
                <strong>{formatBytes(quota.allocated_bytes)}</strong> used ·{" "}
                <strong>{formatBytes(quota.remaining_bytes)}</strong> remaining (
                {quota.percent_used.toFixed(1)}%)
              </span>
            ) : (
              <span>
                Used: <strong>{formatBytes(usedBytes)}</strong>
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {quota && (
            <div className="hidden sm:flex items-center gap-2 rounded-[5px] border border-slate-200 bg-white px-3 py-1.5 text-[11px] dark:border-white/10 dark:bg-[#0b1d29]">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {formatBytes(quota.remaining_bytes)} free
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  quota.level === "full" || quota.level === "critical"
                    ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                    : quota.level === "warning"
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                    : "bg-cyan-50 text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]"
                }`}
              >
                {quota.status_label} · {quota.percent_used.toFixed(1)}%
              </span>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setErrorBanner(null);
              setStatus(null);
              const fd = new FormData();
              fd.append("file", f);
              if (folderId) fd.append("folder_id", folderId);
              const res = await fetch("/api/v1/workspace/drive", {
                method: "POST",
                body: fd,
              }).then((r) => r.json());
              if (res?.success) {
                setStatus(`Uploaded ${res.data.name}.`);
                if (res.data.quota) setQuota(res.data.quota);
                await load();
              } else {
                setErrorBanner(res?.error?.message ?? "Upload failed.");
              }
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={quota ? !quota.can_upload : false}
            title={quota && !quota.can_upload ? "Storage full — delete files permanently or contact admin" : "Upload File"}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" /> {quota && !quota.can_upload ? "Storage Full" : "Upload File"}
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {errorBanner}
        </div>
      )}

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
        </div>
      )}

      {/* Drive Storage Status Card */}
      {quota && (
        <div className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#06122E] dark:text-white">
                Drive Storage Status
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  quota.level === "full" || quota.level === "critical"
                    ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                    : quota.level === "warning"
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                    : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                }`}
              >
                {quota.status_label}
              </span>
            </div>
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {formatBytes(quota.used_bytes)} of {formatBytes(quota.allocated_bytes)} used —{" "}
              {formatBytes(quota.remaining_bytes)} remaining — {quota.percent_used.toFixed(1)}%
            </div>
          </div>

          <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
            <div
              className={`h-full rounded-full transition-all ${
                quota.level === "full" || quota.level === "critical"
                  ? "bg-rose-500"
                  : quota.level === "warning"
                  ? "bg-amber-500"
                  : "bg-[#0891b2] dark:bg-[#67F5FF]"
              }`}
              style={{ width: `${Math.min(100, quota.percent_used)}%` }}
            />
          </div>

          {quota.warning_message ? (
            <p
              className={`mt-2 text-xs font-semibold ${
                quota.level === "warning"
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-rose-600 dark:text-rose-300"
              }`}
            >
              {quota.warning_message}
            </p>
          ) : (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Includes all file versions and items in Recycle Bin until permanently deleted.
            </p>
          )}
        </div>
      )}

      {/* Drive Metrics Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          {
            label: "Storage Used",
            value: formatBytes(usedBytes),
            sub: quota
              ? `of ${formatBytes(quota.allocated_bytes)} (${quota.percent_used.toFixed(1)}%)`
              : "Binary objects",
          },
          { label: "Total Files", value: String(stats.total_files), sub: `${stats.starred_count} starred` },
          { label: "Folders", value: String(stats.total_folders), sub: "Organized spaces" },
          { label: "Active Share Links", value: String(stats.shared_links), sub: "External & internal" },
        ].map((m) => (
          <div
            key={m.label}
            className="rounded-[5px] border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {m.label}
            </div>
            <div className="mt-1 text-lg font-bold text-[#06122E] dark:text-[#67F5FF]">
              {m.value}
            </div>
            <div className="text-[10px] text-slate-500">{m.sub}</div>
          </div>
        ))}
      </div>

      {/* Recent Files on Root Screen */}
      {view === "files" && !folderId && !query.trim() && recentFiles.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Recent Files ({recentFiles.length})
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {recentFiles.map((rf) => {
              const isImg = rf.mime_type.startsWith("image/");
              return (
                <button
                  key={`recent-${rf.id}`}
                  type="button"
                  data-card-btn
                  onClick={async () => {
                    setPreviewText(null);
                    setPreviewFile(rf);
                    if (rf.mime_type.startsWith("text/") || rf.mime_type === "application/json") {
                      const txt = await fetch(`/api/v1/workspace/drive/file/${rf.id}`).then((r) =>
                        r.text()
                      );
                      setPreviewText(txt.slice(0, 50000));
                    }
                  }}
                  className="flex !min-h-0 items-center gap-3 !rounded-[5px] border border-slate-200 bg-white p-2.5 text-left shadow-2xs transition hover:border-[#0891b2] dark:border-white/10 dark:bg-[#0b1d29]"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[5px] bg-slate-100 dark:bg-[#06131c]">
                    {isImg ? (
                      <img
                        src={`/api/v1/workspace/drive/file/${rf.id}`}
                        alt={rf.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <File className="h-5 w-5 text-[#0891b2]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                      {rf.name}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {formatBytes(rf.size_bytes)} · v{rf.version}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
          {(
            [
              ["files", "My Files"],
              ["starred", "Starred"],
              ["shared", "Shared"],
              ["trash", "Recycle Bin"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setView(k);
                setFolderId(null);
              }}
              className={`px-3.5 py-1 text-xs font-semibold ${
                view === k
                  ? "bg-[#06122E] text-[#67F5FF]"
                  : "text-slate-600 dark:text-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex gap-1.5">
            <input
              ref={folderInputRef}
              placeholder="New folder..."
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.currentTarget.nextElementSibling as HTMLButtonElement | null)?.click();
                }
              }}
              className="border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newFolderName.trim()) {
                  setStatus("Enter a folder name in the box first.");
                  folderInputRef.current?.focus();
                  return;
                }
                const res = await fetch("/api/v1/workspace/drive", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "create_folder",
                    name: newFolderName.trim(),
                    parent_id: folderId,
                  }),
                }).then((r) => r.json());
                if (res?.success) {
                  setStatus(`Folder "${res.data.name}" created.`);
                  setNewFolderName("");
                  setView("files");
                  await load();
                } else {
                  setStatus(res?.error?.message ?? "Failed to create folder.");
                }
              }}
              className="flex items-center gap-1 bg-[#0891b2] px-3 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Folder
            </button>
          </div>
          <div className="flex rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
            <button
              type="button"
              data-icon-btn
              onClick={() => setLayoutMode("grid")}
              title="Grid View"
              className={`flex !h-8 !w-8 !min-h-0 items-center justify-center rounded-full ${
                layoutMode === "grid"
                  ? "bg-[#06122E] text-[#67F5FF]"
                  : "text-slate-500 dark:text-slate-300"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-icon-btn
              onClick={() => setLayoutMode("list")}
              title="List View"
              className={`flex !h-8 !w-8 !min-h-0 items-center justify-center rounded-full ${
                layoutMode === "list"
                  ? "bg-[#06122E] text-[#67F5FF]"
                  : "text-slate-500 dark:text-slate-300"
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search files..."
              className="w-full border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
            />
          </div>
        </div>
      </div>

      {folderId && (
        <button
          type="button"
          onClick={() => setFolderId(null)}
          className="text-xs font-semibold text-[#0891b2] hover:underline"
        >
          ← Back to Root
        </button>
      )}

      {view === "files" && folders.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {folders.map((fld) => (
            <div
              key={fld.id}
              className="group relative flex items-center justify-between gap-2 rounded-[5px] border border-slate-200 bg-white p-3.5 shadow-2xs transition hover:border-[#0891b2] dark:border-white/10 dark:bg-[#0b1d29]"
            >
              {renamingFolder?.id === fld.id ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!renamingFolder.name.trim()) return;
                    await fetch("/api/v1/workspace/drive", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        target: "folder",
                        id: fld.id,
                        name: renamingFolder.name.trim(),
                      }),
                    });
                    setRenamingFolder(null);
                    setStatus("Folder renamed.");
                    await load();
                  }}
                  className="flex flex-1 items-center gap-1.5"
                >
                  <input
                    autoFocus
                    value={renamingFolder.name}
                    onChange={(e) =>
                      setRenamingFolder({ id: fld.id, name: e.target.value })
                    }
                    className="!h-7 !min-h-0 flex-1 !rounded-[5px] border border-[#0891b2] bg-slate-50 px-2 text-xs dark:bg-[#06131c] dark:text-white"
                  />
                  <button
                    type="submit"
                    data-card-btn
                    className="!h-7 !min-h-0 !rounded-[5px] bg-[#06122E] px-2 text-[10px] font-semibold text-[#67F5FF]"
                  >
                    Save
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  data-card-btn
                  onClick={() => setFolderId(fld.id)}
                  className="flex min-w-0 flex-1 !min-h-0 items-center gap-2.5 !rounded-[5px] text-left"
                >
                  <Folder className="h-5 w-5 shrink-0 text-[#0891b2]" />
                  <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {fld.name}
                  </span>
                  {fld.is_shared ? (
                    <Share2 className="h-3 w-3 shrink-0 text-emerald-500" />
                  ) : (
                    <Lock className="h-3 w-3 shrink-0 text-slate-400" />
                  )}
                </button>
              )}

              <div className="relative">
                <button
                  type="button"
                  data-icon-btn
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenFolderMenu((prev) => (prev === fld.id ? null : fld.id));
                  }}
                  className={`flex !h-7 !w-7 !min-h-0 items-center justify-center !rounded-[5px] text-slate-500 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10 ${
                    openFolderMenu === fld.id
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>

                {openFolderMenu === fld.id && (
                  <div className="absolute right-0 top-8 z-30 w-40 rounded-[5px] border border-slate-200 bg-white p-1.5 shadow-lg dark:border-white/10 dark:bg-[#06131c]">
                    <button
                      type="button"
                      data-card-btn
                      onClick={() => {
                        setRenamingFolder({ id: fld.id, name: fld.name });
                        setOpenFolderMenu(null);
                      }}
                      className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Rename
                    </button>
                    <button
                      type="button"
                      data-card-btn
                      onClick={() => {
                        setFolderShareTarget(fld);
                        setInternalEmail("");
                        setShareError(null);
                        setOpenFolderMenu(null);
                      }}
                      className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      <Share2 className="h-3.5 w-3.5 text-emerald-600" /> Share Folder
                    </button>
                    <button
                      type="button"
                      data-card-btn
                      onClick={async () => {
                        await fetch(
                          `/api/v1/workspace/drive?folder_id=${encodeURIComponent(fld.id)}`,
                          { method: "DELETE" }
                        );
                        setOpenFolderMenu(null);
                        setStatus(`Folder "${fld.name}" deleted.`);
                        await load();
                      }}
                      className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-[5px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
        {files.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500">
            {folders.length > 0 && !folderId && !query.trim()
              ? "No root-level files. Open a folder above to view its files, or upload a file here."
              : "No files in this view yet. Upload a file to get started."}
          </p>
        ) : layoutMode === "grid" ? (
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {files.map((f) => {
              const lower = f.name.toLowerCase();
              const isImg = f.mime_type.startsWith("image/");
              const isVideo = f.mime_type.startsWith("video/") || /\.(mp4|webm|mov)$/.test(lower);
              const isAudio = f.mime_type.startsWith("audio/") || /\.(mp3|wav|ogg|m4a)$/.test(lower);
              const isPdf = f.mime_type === "application/pdf" || lower.endsWith(".pdf");
              const isText =
                f.mime_type.startsWith("text/") ||
                f.mime_type === "application/json" ||
                /\.(txt|md|csv|json|log|xml)$/.test(lower);
              const canPreview = isImg || isVideo || isAudio || isPdf || isText;

              const openPreview = async () => {
                setPreviewText(null);
                setPreviewFile(f);
                if (isText) {
                  const txt = await fetch(`/api/v1/workspace/drive/file/${f.id}`).then((r) =>
                    r.text()
                  );
                  setPreviewText(txt.slice(0, 50000));
                }
              };

              return (
                <div
                  key={f.id}
                  className="group flex flex-col justify-between rounded-[5px] border border-slate-200 bg-slate-50/50 p-3 transition hover:border-[#0891b2] hover:bg-white dark:border-white/10 dark:bg-[#06131c]"
                >
                  <button
                    type="button"
                    data-card-btn
                    onClick={() => (canPreview ? openPreview() : undefined)}
                    className="flex h-32 w-full !min-h-0 items-center justify-center overflow-hidden !rounded-[5px] bg-slate-100 dark:bg-[#0b1d29]"
                  >
                    {isImg ? (
                      <img
                        src={`/api/v1/workspace/drive/file/${f.id}`}
                        alt={f.name}
                        className="h-full w-full object-cover"
                      />
                    ) : isVideo ? (
                      <div className="flex flex-col items-center gap-1.5 text-[#0891b2]">
                        <Film className="h-9 w-9" />
                        <span className="text-[10px] font-bold uppercase">Video</span>
                      </div>
                    ) : isAudio ? (
                      <div className="flex flex-col items-center gap-1.5 text-[#0891b2]">
                        <Music className="h-9 w-9" />
                        <span className="text-[10px] font-bold uppercase">Audio</span>
                      </div>
                    ) : isPdf ? (
                      <div className="flex flex-col items-center gap-1.5 text-rose-600">
                        <FileText className="h-9 w-9" />
                        <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase">
                          PDF
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 text-slate-500">
                        <File className="h-9 w-9" />
                        <span className="text-[10px] font-bold uppercase">
                          {lower.split(".").pop() || "File"}
                        </span>
                      </div>
                    )}
                  </button>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                        {f.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                        <span>{formatBytes(f.size_bytes)} · v{f.version}</span>
                        {f.shares.length > 0 && (
                          <span className="rounded bg-cyan-50 px-1.5 py-0.5 font-semibold text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
                            {f.shares[0].has_password ? "🔒 Protected" : "Public Link"}
                          </span>
                        )}
                        {(f.permissions?.length ?? 0) > 0 && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            {f.permissions!.length} user{f.permissions!.length > 1 ? "s" : ""}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="relative flex shrink-0 items-center gap-1">
                      {!f.is_trashed && f.is_owner && (
                        <button
                          type="button"
                          data-icon-btn
                          onClick={async () => {
                            await fetch("/api/v1/workspace/drive", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: f.id, is_starred: !f.is_starred }),
                            });
                            await load();
                          }}
                          className={`flex !h-7 !w-7 !min-h-0 items-center justify-center !rounded-[5px] transition hover:bg-slate-100 dark:hover:bg-white/10 ${
                            f.is_starred ? "text-amber-500" : "text-slate-400"
                          }`}
                        >
                          <Star className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        data-icon-btn
                        onClick={() =>
                          setOpenFileMenu((prev) => (prev === f.id ? null : f.id))
                        }
                        className="flex !h-7 !w-7 !min-h-0 items-center justify-center !rounded-[5px] text-slate-500 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>

                      {openFileMenu === f.id && (
                        <div className="absolute bottom-8 right-0 z-30 w-44 rounded-[5px] border border-slate-200 bg-white p-1.5 shadow-xl dark:border-white/10 dark:bg-[#06131c]">
                          {canPreview && (
                            <button
                              type="button"
                              data-card-btn
                              onClick={() => {
                                setOpenFileMenu(null);
                                openPreview();
                              }}
                              className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                            >
                              <Eye className="h-3.5 w-3.5" /> Preview
                            </button>
                          )}
                          <a
                            href={`/api/v1/workspace/drive/file/${f.id}?download=1`}
                            onClick={() => setOpenFileMenu(null)}
                            className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                          >
                            <Download className="h-3.5 w-3.5" /> Download
                          </a>
                          {!f.is_trashed && f.is_owner && (
                            <>
                              <button
                                type="button"
                                data-card-btn
                                onClick={() => {
                                  setOpenFileMenu(null);
                                  setShareTarget(f);
                                  setShareMode("internal");
                                  setInternalEmail("");
                                  setSharePassword("");
                                  setShareError(null);
                                }}
                                className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                              >
                                <Link2 className="h-3.5 w-3.5 text-[#0891b2]" /> Share
                              </button>
                              {f.shares.length > 0 && (
                                <button
                                  type="button"
                                  data-card-btn
                                  onClick={async () => {
                                    const link = `${window.location.origin}/share/${f.shares[0].share_token}`;
                                    const copied = await copyTextToClipboard(link);
                                    setOpenFileMenu(null);
                                    setStatus(
                                      copied
                                        ? `Share link copied: ${link}`
                                        : `Copy failed — link: ${link}`
                                    );
                                  }}
                                  className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                                >
                                  <Share2 className="h-3.5 w-3.5 text-emerald-600" /> Copy Link
                                </button>
                              )}
                              <button
                                type="button"
                                data-card-btn
                                onClick={async () => {
                                  setOpenFileMenu(null);
                                  await fetch("/api/v1/workspace/drive", {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ id: f.id, is_trashed: true }),
                                  });
                                  await load();
                                }}
                                className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Move to Trash
                              </button>
                            </>
                          )}
                          {f.is_trashed && f.is_owner && (
                            <>
                              <button
                                type="button"
                                data-card-btn
                                onClick={async () => {
                                  setOpenFileMenu(null);
                                  await fetch("/api/v1/workspace/drive", {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ id: f.id, is_trashed: false }),
                                  });
                                  await load();
                                }}
                                className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200"
                              >
                                <RotateCcw className="h-3.5 w-3.5" /> Restore
                              </button>
                              <button
                                type="button"
                                data-card-btn
                                onClick={async () => {
                                  setOpenFileMenu(null);
                                  await fetch(
                                    `/api/v1/workspace/drive?id=${encodeURIComponent(f.id)}`,
                                    { method: "DELETE" }
                                  );
                                  await load();
                                }}
                                className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Delete Forever
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/10">
            {files.map((f) => {
              const lower = f.name.toLowerCase();
              const isText =
                f.mime_type.startsWith("text/") ||
                f.mime_type === "application/json" ||
                /\.(txt|md|csv|json|log|xml)$/.test(lower);
              const canPreview =
                f.mime_type.startsWith("image/") ||
                f.mime_type.startsWith("video/") ||
                f.mime_type.startsWith("audio/") ||
                f.mime_type === "application/pdf" ||
                lower.endsWith(".pdf") ||
                isText;
              return (
                <div
                  key={f.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <File className="h-5 w-5 shrink-0 text-[#0891b2]" />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                        {f.name}{" "}
                        <span className="font-normal text-slate-400">v{f.version}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatBytes(f.size_bytes)} · {f.mime_type}
                      </div>
                      {f.shares.length > 0 && (
                        <div className="mt-1 text-[10px] font-mono text-[#0891b2]">
                          Share link: /api/v1/workspace/drive/share/{f.shares[0].share_token}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canPreview && (
                      <button
                        type="button"
                        data-card-btn
                        onClick={async () => {
                          setPreviewText(null);
                          setPreviewFile(f);
                          if (isText) {
                            const txt = await fetch(`/api/v1/workspace/drive/file/${f.id}`).then(
                              (r) => r.text()
                            );
                            setPreviewText(txt.slice(0, 50000));
                          }
                        }}
                        className="flex !h-8 !min-h-0 items-center gap-1 !rounded-[5px] border border-slate-200 px-2.5 text-[11px] font-semibold dark:border-white/10"
                      >
                        <Eye className="h-3 w-3" /> Preview
                      </button>
                    )}
                    <a
                      href={`/api/v1/workspace/drive/file/${f.id}?download=1`}
                      className="flex items-center gap-1 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold dark:border-white/10"
                    >
                      <Download className="h-3 w-3" /> Download
                    </a>
                    {!f.is_trashed && f.is_owner && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch("/api/v1/workspace/drive", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: f.id, is_starred: !f.is_starred }),
                            });
                            await load();
                          }}
                          className={`border px-2.5 py-1 text-[11px] ${
                            f.is_starred
                              ? "border-amber-300 bg-amber-50 text-amber-600"
                              : "border-slate-200 text-slate-600 dark:border-white/10"
                          }`}
                        >
                          <Star className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShareTarget(f);
                            setShareMode("internal");
                            setInternalEmail("");
                            setSharePassword("");
                            setShareError(null);
                          }}
                          className="flex items-center gap-1 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold dark:border-white/10"
                        >
                          <Link2 className="h-3 w-3" /> Share
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch("/api/v1/workspace/drive", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: f.id, is_trashed: true }),
                            });
                            await load();
                          }}
                          className="border border-slate-200 px-2.5 py-1 text-[11px] text-rose-600 dark:border-white/10"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    {f.is_trashed && f.is_owner && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch("/api/v1/workspace/drive", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: f.id, is_trashed: false }),
                            });
                            await load();
                          }}
                          className="flex items-center gap-1 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold dark:border-white/10"
                        >
                          <RotateCcw className="h-3 w-3" /> Restore
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(
                              `/api/v1/workspace/drive?id=${encodeURIComponent(f.id)}`,
                              { method: "DELETE" }
                            );
                            await load();
                          }}
                          className="bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Delete Forever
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

      {previewFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-[12px] bg-white p-4 dark:bg-[#0b1d29]">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {previewFile.name}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/v1/workspace/drive/file/${previewFile.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 rounded-[5px] border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-200"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Open in Tab
                </a>
                <button
                  type="button"
                  data-icon-btn
                  onClick={() => {
                    setPreviewFile(null);
                    setPreviewText(null);
                  }}
                  className="text-slate-500 hover:text-slate-900 dark:text-slate-300"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto rounded-[5px] bg-slate-100 p-3 dark:bg-[#06131c]">
              {previewFile.mime_type.startsWith("image/") ? (
                <img
                  src={`/api/v1/workspace/drive/file/${previewFile.id}`}
                  alt={previewFile.name}
                  className="mx-auto max-h-[75vh] object-contain"
                />
              ) : previewFile.mime_type.startsWith("video/") ||
                /\.(mp4|webm|mov)$/i.test(previewFile.name) ? (
                <video
                  src={`/api/v1/workspace/drive/file/${previewFile.id}`}
                  controls
                  className="mx-auto max-h-[75vh] w-full rounded-[5px] bg-black"
                />
              ) : previewFile.mime_type.startsWith("audio/") ||
                /\.(mp3|wav|ogg|m4a)$/i.test(previewFile.name) ? (
                <div className="flex h-40 items-center justify-center">
                  <audio
                    src={`/api/v1/workspace/drive/file/${previewFile.id}`}
                    controls
                    className="w-full max-w-md"
                  />
                </div>
              ) : previewText !== null ? (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs text-slate-800 dark:text-slate-200">
                  {previewText}
                </pre>
              ) : (
                <iframe
                  src={`/api/v1/workspace/drive/file/${previewFile.id}#toolbar=1`}
                  title={previewFile.name}
                  className="h-[75vh] w-full rounded-[5px] bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {shareTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md space-y-4 rounded-[8px] bg-white p-6 shadow-xl dark:bg-[#0b1d29]">
            <div className="flex items-center justify-between">
              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                Share &ldquo;{shareTarget.name}&rdquo;
              </h3>
              <button
                type="button"
                data-icon-btn
                onClick={() => setShareTarget(null)}
                className="text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-1 rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
              <button
                type="button"
                data-card-btn
                onClick={() => {
                  setShareMode("internal");
                  setShareError(null);
                }}
                className={`flex-1 !min-h-0 rounded-full py-1.5 text-xs font-semibold ${
                  shareMode === "internal"
                    ? "bg-[#06122E] text-[#67F5FF]"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                App User (Internal)
              </button>
              <button
                type="button"
                data-card-btn
                onClick={() => {
                  setShareMode("external");
                  setShareError(null);
                }}
                className={`flex-1 !min-h-0 rounded-full py-1.5 text-xs font-semibold ${
                  shareMode === "external"
                    ? "bg-[#06122E] text-[#67F5FF]"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                External Link (Non-User)
              </button>
            </div>

            {shareError && (
              <p className="rounded-[5px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {shareError}
              </p>
            )}

            {shareMode === "internal" ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setShareError(null);
                  const res = await fetch("/api/v1/workspace/drive", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "share_internal",
                      target_type: "file",
                      target_id: shareTarget.id,
                      email: internalEmail,
                      permission: internalPerm,
                    }),
                  }).then((r) => r.json());
                  if (res?.success) {
                    setStatus(`Shared "${shareTarget.name}" with ${res.data.email}.`);
                    setInternalEmail("");
                    await load();
                    setShareTarget(null);
                  } else {
                    setShareError(res?.error?.message ?? "Could not share with user.");
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    PingMail User Email (Application users only)
                  </label>
                  <input
                    type="email"
                    required
                    list="pingmail-org-users"
                    placeholder="colleague@yourdomain.com"
                    value={internalEmail}
                    onChange={(e) => setInternalEmail(e.target.value)}
                    className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                  <datalist id="pingmail-org-users">
                    {orgUsers.map((u) => (
                      <option key={u.id} value={u.email}>
                        {u.name}
                      </option>
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Permission
                  </label>
                  <select
                    value={internalPerm}
                    onChange={(e) => setInternalPerm(e.target.value as "view" | "edit")}
                    className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  >
                    <option value="view">Can View &amp; Download</option>
                    <option value="edit">Can Edit</option>
                  </select>
                </div>
                {(shareTarget.permissions?.length ?? 0) > 0 && (
                  <div className="space-y-1 border-t border-slate-100 pt-2 text-xs dark:border-white/10">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      Shared With
                    </div>
                    {shareTarget.permissions?.map((p) => (
                      <div key={p.id} className="flex items-center justify-between">
                        <span>
                          {p.email} ({p.permission})
                        </span>
                        <button
                          type="button"
                          data-card-btn
                          onClick={async () => {
                            await fetch("/api/v1/workspace/drive", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "revoke_permission",
                                permission_id: p.id,
                              }),
                            });
                            await load();
                            setShareTarget(null);
                          }}
                          className="!min-h-0 text-[11px] font-semibold text-rose-600"
                        >
                          Revoke
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShareTarget(null)}
                    className="border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
                  >
                    Share with User
                  </button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await fetch("/api/v1/workspace/drive", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "create_share",
                      file_id: shareTarget.id,
                      password: sharePassword.trim() || undefined,
                      expires_hours: shareHours,
                    }),
                  }).then((r) => r.json());
                  if (res?.success) {
                    setStatus(
                      `External share link created for ${shareTarget.name}${sharePassword.trim() ? " (password protected)" : ""}.`
                    );
                    setShareTarget(null);
                    await load();
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Optional Password Protection
                  </label>
                  <input
                    type="password"
                    placeholder="Leave blank for public link"
                    value={sharePassword}
                    onChange={(e) => setSharePassword(e.target.value)}
                    className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Link Expiry
                  </label>
                  <select
                    value={shareHours}
                    onChange={(e) => setShareHours(Number(e.target.value))}
                    className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                  >
                    <option value={24}>24 Hours</option>
                    <option value={168}>7 Days</option>
                    <option value={720}>30 Days</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShareTarget(null)}
                    className="border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
                  >
                    Create Public Link
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {folderShareTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md space-y-4 rounded-[8px] bg-white p-6 shadow-xl dark:bg-[#0b1d29]">
            <div className="flex items-center justify-between">
              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                Share Folder &ldquo;{folderShareTarget.name}&rdquo;
              </h3>
              <button
                type="button"
                data-icon-btn
                onClick={() => setFolderShareTarget(null)}
                className="text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Folders can only be shared with users inside your PingMail application.
            </p>
            {shareError && (
              <p className="rounded-[5px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {shareError}
              </p>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setShareError(null);
                const res = await fetch("/api/v1/workspace/drive", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "share_internal",
                    target_type: "folder",
                    target_id: folderShareTarget.id,
                    email: internalEmail,
                    permission: internalPerm,
                  }),
                }).then((r) => r.json());
                if (res?.success) {
                  setStatus(`Folder "${folderShareTarget.name}" shared with ${res.data.email}.`);
                  setInternalEmail("");
                  setFolderShareTarget(null);
                  await load();
                } else {
                  setShareError(res?.error?.message ?? "Could not share folder.");
                }
              }}
              className="space-y-3"
            >
              <input
                type="email"
                required
                list="pingmail-org-users-folder"
                placeholder="Enter PingMail user email..."
                value={internalEmail}
                onChange={(e) => setInternalEmail(e.target.value)}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <datalist id="pingmail-org-users-folder">
                {orgUsers.map((u) => (
                  <option key={u.id} value={u.email}>
                    {u.name}
                  </option>
                ))}
              </datalist>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await fetch("/api/v1/workspace/drive", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        target: "folder",
                        id: folderShareTarget.id,
                        is_shared: !folderShareTarget.is_shared,
                      }),
                    });
                    setStatus(
                      !folderShareTarget.is_shared
                        ? `Folder "${folderShareTarget.name}" shared with entire organization.`
                        : `Folder "${folderShareTarget.name}" set to private.`
                    );
                    setFolderShareTarget(null);
                    await load();
                  }}
                  className="border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-white/10 dark:text-slate-200"
                >
                  {folderShareTarget.is_shared ? "Make Private" : "Share with Whole Org"}
                </button>
                <button
                  type="submit"
                  className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
                >
                  Share with User
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
