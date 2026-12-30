"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Eye,
  File,
  Folder,
  FolderOpen,
  Link2,
  Lock,
  MoreVertical,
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

interface DriveFolder {
  id: string;
  parent_id: string | null;
  name: string;
  is_shared: boolean;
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
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkspaceDriveApp() {
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [usedBytes, setUsedBytes] = useState(0);
  const [view, setView] = useState<"files" | "starred" | "shared" | "trash">("files");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [blockedMsg, setBlockedMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [previewFile, setPreviewFile] = useState<DriveFile | null>(null);
  const [openFolderMenu, setOpenFolderMenu] = useState<string | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ id: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ view });
      if (folderId) params.set("folder_id", folderId);
      if (query.trim()) params.set("q", query.trim());
      const res = await fetch(`/api/v1/workspace/drive?${params.toString()}`).then((r) =>
        r.json()
      );
      if (res?.success) {
        setBlockedMsg(null);
        setFolders(res.data.folders);
        setFiles(res.data.files);
        setUsedBytes(res.data.used_bytes);
      } else if (
        res?.error?.code === "PLAN_ENTITLEMENT_REQUIRED" ||
        res?.error?.code === "APP_DISABLED_BY_ADMIN"
      ) {
        setBlockedMsg(res.error.message);
      }
    } finally {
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
            Secure cloud file storage, image/PDF preview, share links, and recycle bin · Used:{" "}
            <strong>{formatBytes(usedBytes)}</strong>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.append("file", f);
              if (folderId) fd.append("folder_id", folderId);
              const res = await fetch("/api/v1/workspace/drive", {
                method: "POST",
                body: fd,
              }).then((r) => r.json());
              if (res?.success) {
                setStatus(`Uploaded ${res.data.name}.`);
                await load();
              } else {
                setStatus(res?.error?.message ?? "Upload failed.");
              }
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
          >
            <Upload className="h-3.5 w-3.5" /> Upload File
          </button>
        </div>
      </div>

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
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
                      onClick={async () => {
                        await fetch("/api/v1/workspace/drive", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            target: "folder",
                            id: fld.id,
                            is_shared: !fld.is_shared,
                          }),
                        });
                        setOpenFolderMenu(null);
                        setStatus(
                          !fld.is_shared
                            ? `Folder "${fld.name}" shared with organization.`
                            : `Folder "${fld.name}" locked to private.`
                        );
                        await load();
                      }}
                      className="flex w-full !min-h-0 items-center gap-2 !rounded-[5px] px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      {fld.is_shared ? (
                        <>
                          <Lock className="h-3.5 w-3.5 text-amber-600" /> Make Private
                        </>
                      ) : (
                        <>
                          <Share2 className="h-3.5 w-3.5 text-emerald-600" /> Share Folder
                        </>
                      )}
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

      <div className="rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]">
        {files.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500">
            No files in this view yet. Upload a file to get started.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/10">
            {files.map((f) => {
              const canPreview =
                f.mime_type.startsWith("image/") || f.mime_type === "application/pdf";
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
                        onClick={() => setPreviewFile(f)}
                        className="flex items-center gap-1 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold dark:border-white/10"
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
                          onClick={async () => {
                            const res = await fetch("/api/v1/workspace/drive", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "create_share",
                                file_id: f.id,
                                expires_hours: 168,
                              }),
                            }).then((r) => r.json());
                            if (res?.success) {
                              setStatus(`Share link created for ${f.name} (expires in 7 days).`);
                              await load();
                            }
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
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                {previewFile.name}
              </span>
              <button
                type="button"
                data-icon-btn
                onClick={() => setPreviewFile(null)}
                className="text-slate-500 hover:text-slate-900 dark:text-slate-300"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto rounded-[8px] bg-slate-100 p-2 dark:bg-[#06131c]">
              {previewFile.mime_type.startsWith("image/") ? (
                <img
                  src={`/api/v1/workspace/drive/file/${previewFile.id}`}
                  alt={previewFile.name}
                  className="mx-auto max-h-[75vh] object-contain"
                />
              ) : (
                <iframe
                  src={`/api/v1/workspace/drive/file/${previewFile.id}`}
                  title={previewFile.name}
                  className="h-[75vh] w-full rounded"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
