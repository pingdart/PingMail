"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Download, Eye, File, Lock, ShieldCheck } from "lucide-react";

interface ShareMeta {
  name: string;
  mime_type: string;
  size_bytes: number;
  password_required: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function PublicDriveSharePage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";

  const [meta, setMeta] = useState<ShareMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const loadMeta = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`/api/v1/workspace/drive/share/${encodeURIComponent(token)}`).then(
        (r) => r.json()
      );
      if (res?.success) {
        setMeta(res.data);
        setError(null);
      } else {
        setError(res?.error?.message ?? "Share link not found or expired.");
      }
    } catch {
      setError("Could not reach PingMail server.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadMeta();
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [loadMeta, previewUrl]);

  const handleUnlockOrDownload = async (mode: "download" | "preview") => {
    if (!meta) return;
    setError(null);
    setUnlocking(true);
    try {
      const res = await fetch(`/api/v1/workspace/drive/share/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        setError(errJson?.error?.message ?? "Incorrect password or link expired.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (mode === "preview") {
        setPreviewUrl(url);
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = meta.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-[#030b1c] via-[#06122E] to-[#0a2352] px-4 py-10 text-white">
      <div className="w-full max-w-lg rounded-[12px] bg-white p-7 text-slate-900 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[#06122E]">
            <img src="/logo.png" alt="PingMail" className="h-6 w-6 object-contain" />
          </div>
          <div>
            <h1 className="text-base font-bold text-[#06122E]">PingMail Drive Share</h1>
            <p className="text-[11px] text-slate-500">Secure external file sharing</p>
          </div>
        </div>

        {loading ? (
          <p className="py-10 text-center text-xs font-semibold text-slate-500">
            Loading shared file...
          </p>
        ) : error && !meta ? (
          <div className="mt-5 rounded-[8px] border border-rose-200 bg-rose-50 p-4 text-center text-xs font-semibold text-rose-700">
            {error}
          </div>
        ) : meta ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-center gap-3 rounded-[8px] border border-slate-200 bg-slate-50 p-3.5">
              <File className="h-7 w-7 shrink-0 text-[#0891b2]" />
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-slate-900">{meta.name}</div>
                <div className="text-xs text-slate-500">
                  {formatBytes(meta.size_bytes)} · {meta.mime_type}
                </div>
              </div>
            </div>

            {meta.password_required && (
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Lock className="h-3.5 w-3.5 text-[#0891b2]" />
                  Password Required
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter share password..."
                  className="w-full border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-[#0891b2]"
                />
              </div>
            )}

            {error && (
              <p className="rounded-[5px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {error}
              </p>
            )}

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={unlocking}
                onClick={() => handleUnlockOrDownload("download")}
                className="flex flex-1 items-center justify-center gap-2 bg-[#06122E] px-4 py-2.5 text-xs font-semibold text-[#67F5FF] hover:bg-[#0c214e] disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {unlocking ? "Decrypting..." : "Download File"}
              </button>
              {(meta.mime_type.startsWith("image/") ||
                meta.mime_type === "application/pdf" ||
                meta.mime_type.startsWith("video/")) && (
                <button
                  type="button"
                  disabled={unlocking}
                  onClick={() => handleUnlockOrDownload("preview")}
                  className="flex items-center justify-center gap-1.5 border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Eye className="h-4 w-4" /> Preview
                </button>
              )}
            </div>

            {previewUrl && (
              <div className="mt-3 overflow-hidden rounded-[8px] border border-slate-200 bg-slate-100 p-2">
                {meta.mime_type.startsWith("image/") ? (
                  <img src={previewUrl} alt={meta.name} className="mx-auto max-h-80 object-contain" />
                ) : meta.mime_type.startsWith("video/") ? (
                  <video src={previewUrl} controls className="max-h-80 w-full rounded" />
                ) : (
                  <iframe src={previewUrl} title={meta.name} className="h-80 w-full rounded bg-white" />
                )}
              </div>
            )}

            <div className="flex items-center justify-center gap-1.5 pt-2 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              Powered by PingMail Self-Hosted Drive
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
