import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { hashPassword } from "@/lib/crypto";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { deleteDriveObject, putDriveObject } from "@/lib/drive-storage";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB per upload

export async function GET(req: Request) {
  const access = await requireWorkspaceAccess("drive");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const folderId = url.searchParams.get("folder_id")?.trim() || null;
  const view = url.searchParams.get("view") || "files";
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  const [folderRows] = await getPool().query<mysql.RowDataPacket[]>(
    folderId
      ? `SELECT id, parent_id, name, is_shared, created_at
         FROM workspace_drive_folders
         WHERE domain_id = ? AND (owner_mailbox_id = ? OR is_shared = TRUE) AND parent_id = ?
         ORDER BY name ASC`
      : `SELECT id, parent_id, name, is_shared, created_at
         FROM workspace_drive_folders
         WHERE domain_id = ? AND (owner_mailbox_id = ? OR is_shared = TRUE) AND parent_id IS NULL
         ORDER BY name ASC`,
    folderId ? [mailbox.domain_id, mailbox.id, folderId] : [mailbox.domain_id, mailbox.id]
  );

  let fileSql = `SELECT id, folder_id, owner_mailbox_id, name, mime_type, size_bytes, sha256,
                        is_shared, is_starred, is_trashed, version, created_at, updated_at
                 FROM workspace_drive_files
                 WHERE domain_id = ? AND (owner_mailbox_id = ? OR is_shared = TRUE)`;
  const params: unknown[] = [mailbox.domain_id, mailbox.id];

  if (view === "trash") {
    fileSql += " AND is_trashed = TRUE AND owner_mailbox_id = ?";
    params.push(mailbox.id);
  } else {
    fileSql += " AND is_trashed = FALSE";
    if (view === "starred") {
      fileSql += " AND is_starred = TRUE";
    } else if (view === "shared") {
      fileSql += " AND is_shared = TRUE";
    } else if (!q) {
      if (folderId) {
        fileSql += " AND folder_id = ?";
        params.push(folderId);
      } else {
        fileSql += " AND folder_id IS NULL";
      }
    }
  }
  fileSql += " ORDER BY updated_at DESC LIMIT 300";

  const [fileRows] = await getPool().query<mysql.RowDataPacket[]>(fileSql, params);

  const [usageRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes FROM workspace_drive_files WHERE owner_mailbox_id = ? AND is_trashed = FALSE",
    [mailbox.id]
  );

  const fileIds = fileRows.map((f) => String(f.id));
  const shareMap = new Map<string, { id: string; share_token: string; has_password: boolean; expires_at: string | null }[]>();
  if (fileIds.length > 0) {
    const ph = fileIds.map(() => "?").join(",");
    const [shareRows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, file_id, share_token, password_hash, expires_at
       FROM workspace_drive_shares
       WHERE file_id IN (${ph}) AND domain_id = ?`,
      [...fileIds, mailbox.domain_id]
    );
    for (const s of shareRows) {
      const fid = String(s.file_id);
      const list = shareMap.get(fid) ?? [];
      list.push({
        id: String(s.id),
        share_token: String(s.share_token),
        has_password: Boolean(s.password_hash),
        expires_at: s.expires_at ? String(s.expires_at) : null,
      });
      shareMap.set(fid, list);
    }
  }

  let files = fileRows.map((f) => ({
    id: String(f.id),
    folder_id: f.folder_id ? String(f.folder_id) : null,
    is_owner: String(f.owner_mailbox_id) === mailbox.id,
    name: String(f.name),
    mime_type: String(f.mime_type),
    size_bytes: Number(f.size_bytes ?? 0),
    sha256: String(f.sha256),
    is_shared: Boolean(f.is_shared),
    is_starred: Boolean(f.is_starred),
    is_trashed: Boolean(f.is_trashed),
    version: Number(f.version ?? 1),
    updated_at: String(f.updated_at),
    shares: shareMap.get(String(f.id)) ?? [],
  }));

  if (q) {
    files = files.filter((f) => f.name.toLowerCase().includes(q));
  }

  return ok({
    folders: folderRows.map((d) => ({
      id: String(d.id),
      parent_id: d.parent_id ? String(d.parent_id) : null,
      name: String(d.name),
      is_shared: Boolean(d.is_shared),
    })),
    files,
    used_bytes: Number(usageRows[0]?.used_bytes ?? 0),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("drive");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return fail("VALIDATION_ERROR", "A file upload is required.", 400);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return fail("FILE_TOO_LARGE", "File exceeds 50 MB limit.", 413);
    }
    const folderIdRaw = form.get("folder_id");
    const folderId =
      typeof folderIdRaw === "string" && folderIdRaw.trim() ? folderIdRaw.trim() : null;
    const replaceFileIdRaw = form.get("replace_file_id");
    const replaceFileId =
      typeof replaceFileIdRaw === "string" && replaceFileIdRaw.trim()
        ? replaceFileIdRaw.trim()
        : null;

    const bytes = Buffer.from(await file.arrayBuffer());
    const safeName = file.name.replace(/[/\\]/g, "_").trim() || "untitled";
    const mimeType = file.type || "application/octet-stream";

    if (replaceFileId) {
      const [existing] = await getPool().query<mysql.RowDataPacket[]>(
        "SELECT id, version FROM workspace_drive_files WHERE id = ? AND owner_mailbox_id = ? LIMIT 1",
        [replaceFileId, mailbox.id]
      );
      if (existing.length === 0) return fail("NOT_FOUND", "File not found.", 404);
      const nextVer = Number(existing[0].version ?? 1) + 1;
      const stored = await putDriveObject(mailbox.domain_id, replaceFileId, nextVer, bytes);
      await getPool().query(
        "INSERT INTO workspace_drive_versions (id, file_id, version, storage_key, size_bytes, sha256, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
          crypto.randomUUID(),
          replaceFileId,
          nextVer,
          stored.storageKey,
          stored.sizeBytes,
          stored.sha256,
          mailbox.id,
        ]
      );
      await getPool().query(
        `UPDATE workspace_drive_files
         SET storage_key = ?, size_bytes = ?, sha256 = ?, mime_type = ?, version = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [stored.storageKey, stored.sizeBytes, stored.sha256, mimeType, nextVer, replaceFileId]
      );
      return ok({ id: replaceFileId, version: nextVer, name: safeName }, 201);
    }

    const fileId = crypto.randomUUID();
    const stored = await putDriveObject(mailbox.domain_id, fileId, 1, bytes);
    await getPool().query(
      `INSERT INTO workspace_drive_files
        (id, domain_id, owner_mailbox_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, sha256, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, 1)`,
      [
        fileId,
        mailbox.domain_id,
        mailbox.id,
        folderId,
        safeName,
        mimeType,
        stored.sizeBytes,
        stored.storageKey,
        stored.sha256,
      ]
    );
    await getPool().query(
      "INSERT INTO workspace_drive_versions (id, file_id, version, storage_key, size_bytes, sha256, uploaded_by) VALUES (?, ?, 1, ?, ?, ?, ?)",
      [crypto.randomUUID(), fileId, stored.storageKey, stored.sizeBytes, stored.sha256, mailbox.id]
    );
    return ok({ id: fileId, name: safeName, size_bytes: stored.sizeBytes }, 201);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const action = typeof body.action === "string" ? body.action : "";
  if (action === "create_folder") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return fail("VALIDATION_ERROR", "Folder name is required.", 400);
    const id = crypto.randomUUID();
    await getPool().query(
      "INSERT INTO workspace_drive_folders (id, domain_id, owner_mailbox_id, parent_id, name, is_shared) VALUES (?, ?, ?, ?, ?, ?)",
      [
        id,
        mailbox.domain_id,
        mailbox.id,
        typeof body.parent_id === "string" && body.parent_id.trim() ? body.parent_id.trim() : null,
        name,
        body.is_shared === true,
      ]
    );
    return ok({ id, name }, 201);
  }

  if (action === "create_share") {
    const fileId = typeof body.file_id === "string" ? body.file_id.trim() : "";
    if (!fileId) return fail("VALIDATION_ERROR", "file_id is required.", 400);
    const [fRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_drive_files WHERE id = ? AND owner_mailbox_id = ? LIMIT 1",
      [fileId, mailbox.id]
    );
    if (fRows.length === 0) return fail("NOT_FOUND", "File not found.", 404);

    const token = crypto.randomBytes(24).toString("hex");
    const passwordRaw = typeof body.password === "string" ? body.password.trim() : "";
    const passwordHash = passwordRaw ? await hashPassword(passwordRaw) : null;
    const expiresHours = Number(body.expires_hours ?? 0);
    const expiresAt =
      Number.isFinite(expiresHours) && expiresHours > 0
        ? new Date(Date.now() + expiresHours * 3600 * 1000)
        : null;

    const shareId = crypto.randomUUID();
    await getPool().query(
      "INSERT INTO workspace_drive_shares (id, file_id, domain_id, share_token, password_hash, expires_at, allow_download, created_by) VALUES (?, ?, ?, ?, ?, ?, TRUE, ?)",
      [shareId, fileId, mailbox.domain_id, token, passwordHash, expiresAt, mailbox.id]
    );
    return ok({ id: shareId, share_token: token }, 201);
  }

  if (action === "revoke_share") {
    const shareId = typeof body.share_id === "string" ? body.share_id.trim() : "";
    if (!shareId) return fail("VALIDATION_ERROR", "share_id is required.", 400);
    await getPool().query(
      "DELETE FROM workspace_drive_shares WHERE id = ? AND created_by = ?",
      [shareId, mailbox.id]
    );
    return ok({ revoked: shareId });
  }

  return fail("VALIDATION_ERROR", "Unsupported Drive action.", 400);
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("drive");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return fail("VALIDATION_ERROR", "id is required.", 400);

  if (body.target === "folder") {
    const [fRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_drive_folders WHERE id = ? AND owner_mailbox_id = ? LIMIT 1",
      [id, mailbox.id]
    );
    if (fRows.length === 0) return fail("NOT_FOUND", "Folder not found.", 404);
    if (typeof body.name === "string" && body.name.trim()) {
      await getPool().query(
        "UPDATE workspace_drive_folders SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [body.name.trim().replace(/[/\\]/g, "_"), id]
      );
    }
    if (typeof body.is_shared === "boolean") {
      await getPool().query(
        "UPDATE workspace_drive_folders SET is_shared = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [body.is_shared, id]
      );
    }
    return ok({ id, updated: true });
  }

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM workspace_drive_files WHERE id = ? AND owner_mailbox_id = ? LIMIT 1",
    [id, mailbox.id]
  );
  if (rows.length === 0) return fail("NOT_FOUND", "File not found.", 404);

  if (typeof body.is_starred === "boolean") {
    await getPool().query("UPDATE workspace_drive_files SET is_starred = ? WHERE id = ?", [
      body.is_starred,
      id,
    ]);
  }
  if (typeof body.is_shared === "boolean") {
    await getPool().query("UPDATE workspace_drive_files SET is_shared = ? WHERE id = ?", [
      body.is_shared,
      id,
    ]);
  }
  if (typeof body.is_trashed === "boolean") {
    await getPool().query(
      "UPDATE workspace_drive_files SET is_trashed = ?, trashed_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = ?",
      [body.is_trashed, body.is_trashed, id]
    );
  }
  if (typeof body.name === "string" && body.name.trim()) {
    await getPool().query("UPDATE workspace_drive_files SET name = ? WHERE id = ?", [
      body.name.trim().replace(/[/\\]/g, "_"),
      id,
    ]);
  }

  return ok({ id, updated: true });
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("drive");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const folderId = url.searchParams.get("folder_id")?.trim() ?? "";
  if (folderId) {
    await getPool().query(
      "UPDATE workspace_drive_files SET folder_id = NULL WHERE folder_id = ? AND owner_mailbox_id = ?",
      [folderId, mailbox.id]
    );
    await getPool().query(
      "DELETE FROM workspace_drive_folders WHERE id = ? AND owner_mailbox_id = ?",
      [folderId, mailbox.id]
    );
    return ok({ deleted_folder: folderId });
  }

  const id = url.searchParams.get("id")?.trim() ?? "";
  if (!id) return fail("VALIDATION_ERROR", "File id is required.", 400);

  const [verRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT v.storage_key FROM workspace_drive_versions v
     JOIN workspace_drive_files f ON f.id = v.file_id
     WHERE f.id = ? AND f.owner_mailbox_id = ?`,
    [id, mailbox.id]
  );
  for (const v of verRows) {
    await deleteDriveObject(String(v.storage_key));
  }

  await getPool().query("DELETE FROM workspace_drive_shares WHERE file_id = ?", [id]);
  await getPool().query("DELETE FROM workspace_drive_versions WHERE file_id = ?", [id]);
  await getPool().query("DELETE FROM workspace_drive_files WHERE id = ? AND owner_mailbox_id = ?", [
    id,
    mailbox.id,
  ]);

  return ok({ deleted: id });
}
