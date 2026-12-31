import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { hashPassword } from "@/lib/crypto";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import {
  formatDriveBytes,
  getMailboxDriveQuotaStatus,
  runWithDriveQuotaCheck,
} from "@/lib/drive-quota";
import { deleteDriveObject, putDriveObject } from "@/lib/drive-storage";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";
import { emitWorkspaceNotification } from "@/lib/workspace-notifications";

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
      ? `SELECT DISTINCT d.id, d.parent_id, d.name, d.is_shared, d.created_at
         FROM workspace_drive_folders d
         LEFT JOIN workspace_drive_permissions p
           ON p.target_type = 'folder' AND p.target_id = d.id AND p.grantee_mailbox_id = ?
         WHERE d.domain_id = ? AND (d.owner_mailbox_id = ? OR d.is_shared = TRUE OR p.id IS NOT NULL) AND d.parent_id = ?
         ORDER BY d.name ASC`
      : `SELECT DISTINCT d.id, d.parent_id, d.name, d.is_shared, d.created_at
         FROM workspace_drive_folders d
         LEFT JOIN workspace_drive_permissions p
           ON p.target_type = 'folder' AND p.target_id = d.id AND p.grantee_mailbox_id = ?
         WHERE d.domain_id = ? AND (d.owner_mailbox_id = ? OR d.is_shared = TRUE OR p.id IS NOT NULL) AND d.parent_id IS NULL
         ORDER BY d.name ASC`,
    folderId
      ? [mailbox.id, mailbox.domain_id, mailbox.id, folderId]
      : [mailbox.id, mailbox.domain_id, mailbox.id]
  );

  let fileSql = `SELECT DISTINCT f.id, f.folder_id, f.owner_mailbox_id, f.name, f.mime_type, f.size_bytes, f.sha256,
                        f.is_shared, f.is_starred, f.is_trashed, f.version, f.created_at, f.updated_at
                 FROM workspace_drive_files f
                 LEFT JOIN workspace_drive_permissions p
                   ON p.target_type = 'file' AND p.target_id = f.id AND p.grantee_mailbox_id = ?
                 WHERE f.domain_id = ? AND (f.owner_mailbox_id = ? OR f.is_shared = TRUE OR p.id IS NOT NULL)`;
  const params: unknown[] = [mailbox.id, mailbox.domain_id, mailbox.id];

  if (view === "trash") {
    fileSql += " AND f.is_trashed = TRUE AND f.owner_mailbox_id = ?";
    params.push(mailbox.id);
  } else {
    fileSql += " AND f.is_trashed = FALSE";
    if (view === "starred") {
      fileSql += " AND f.is_starred = TRUE";
    } else if (view === "shared") {
      fileSql += " AND (f.is_shared = TRUE OR p.id IS NOT NULL)";
    } else if (!q) {
      if (folderId) {
        fileSql += " AND f.folder_id = ?";
        params.push(folderId);
      } else {
        fileSql += " AND f.folder_id IS NULL";
      }
    }
  }
  fileSql += " ORDER BY f.updated_at DESC LIMIT 300";

  const [fileRows] = await getPool().query<mysql.RowDataPacket[]>(fileSql, params);

  const quota = await getMailboxDriveQuotaStatus(mailbox.id);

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

  const [orgUsers] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, email, display_name FROM mailboxes WHERE domain_id = ? AND status = 'active' ORDER BY email ASC",
    [mailbox.domain_id]
  );

  const [permRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, target_type, target_id, grantee_email, permission FROM workspace_drive_permissions WHERE domain_id = ?",
    [mailbox.domain_id]
  );
  const permMap = new Map<string, { id: string; email: string; permission: string }[]>();
  for (const p of permRows) {
    const key = `${String(p.target_type)}:${String(p.target_id)}`;
    const list = permMap.get(key) ?? [];
    list.push({
      id: String(p.id),
      email: String(p.grantee_email),
      permission: String(p.permission),
    });
    permMap.set(key, list);
  }

  const [recentRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT f.id, f.folder_id, f.owner_mailbox_id, f.name, f.mime_type, f.size_bytes,
            f.is_shared, f.is_starred, f.version, f.updated_at
     FROM workspace_drive_files f
     LEFT JOIN workspace_drive_permissions p
       ON p.target_type = 'file' AND p.target_id = f.id AND p.grantee_mailbox_id = ?
     WHERE f.domain_id = ? AND f.is_trashed = FALSE
       AND (f.owner_mailbox_id = ? OR f.is_shared = TRUE OR p.id IS NOT NULL)
     ORDER BY f.updated_at DESC
     LIMIT 8`,
    [mailbox.id, mailbox.domain_id, mailbox.id]
  );

  const [countRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT
       (SELECT COUNT(*) FROM workspace_drive_files WHERE owner_mailbox_id = ? AND is_trashed = FALSE) AS total_files,
       (SELECT COUNT(*) FROM workspace_drive_folders WHERE owner_mailbox_id = ?) AS total_folders,
       (SELECT COUNT(*) FROM workspace_drive_files WHERE owner_mailbox_id = ? AND is_trashed = FALSE AND is_starred = TRUE) AS starred_count,
       (SELECT COUNT(DISTINCT id) FROM workspace_drive_shares WHERE created_by = ?) AS shared_links`,
    [mailbox.id, mailbox.id, mailbox.id, mailbox.id]
  );

  const statsRow = countRows[0] ?? {};

  return ok({
    folders: folderRows.map((d) => ({
      id: String(d.id),
      parent_id: d.parent_id ? String(d.parent_id) : null,
      name: String(d.name),
      is_shared: Boolean(d.is_shared),
      permissions: permMap.get(`folder:${String(d.id)}`) ?? [],
    })),
    files: files.map((f) => ({
      ...f,
      permissions: permMap.get(`file:${f.id}`) ?? [],
    })),
    recent_files: recentRows.map((f) => ({
      id: String(f.id),
      folder_id: f.folder_id ? String(f.folder_id) : null,
      is_owner: String(f.owner_mailbox_id) === mailbox.id,
      name: String(f.name),
      mime_type: String(f.mime_type),
      size_bytes: Number(f.size_bytes ?? 0),
      is_shared: Boolean(f.is_shared),
      is_starred: Boolean(f.is_starred),
      is_trashed: false,
      version: Number(f.version ?? 1),
      updated_at: String(f.updated_at),
      shares: shareMap.get(String(f.id)) ?? [],
      permissions: permMap.get(`file:${String(f.id)}`) ?? [],
    })),
    stats: {
      total_files: Number(statsRow.total_files ?? 0),
      total_folders: Number(statsRow.total_folders ?? 0),
      starred_count: Number(statsRow.starred_count ?? 0),
      shared_links: Number(statsRow.shared_links ?? 0),
    },
    used_bytes: quota.used_bytes,
    quota,
    org_users: orgUsers.map((u) => ({
      id: String(u.id),
      email: String(u.email),
      name: String(u.display_name || u.email),
    })),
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
    const rawFiles = [...form.getAll("file"), ...form.getAll("files")].filter(
      (item): item is File => item instanceof File
    );
    if (rawFiles.length === 0) {
      return fail("VALIDATION_ERROR", "A file upload is required.", 400);
    }
    for (const f of rawFiles) {
      if (f.size > MAX_UPLOAD_BYTES) {
        return fail("FILE_TOO_LARGE", `File "${f.name}" exceeds 50 MB limit.`, 413);
      }
    }

    const folderIdRaw = form.get("folder_id");
    const folderId =
      typeof folderIdRaw === "string" && folderIdRaw.trim() ? folderIdRaw.trim() : null;
    const replaceFileIdRaw = form.get("replace_file_id");
    const replaceFileId =
      typeof replaceFileIdRaw === "string" && replaceFileIdRaw.trim()
        ? replaceFileIdRaw.trim()
        : null;

    if (replaceFileId && rawFiles.length > 1) {
      return fail("VALIDATION_ERROR", "Only one file can be uploaded when replacing a version.", 400);
    }

    const totalIncomingBytes = rawFiles.reduce((sum, f) => sum + f.size, 0);

    try {
      const check = await runWithDriveQuotaCheck(
        mailbox.id,
        totalIncomingBytes,
        async (conn) => {
          const writtenKeys: string[] = [];
          try {
            if (replaceFileId) {
              const file = rawFiles[0];
              const bytes = Buffer.from(await file.arrayBuffer());
              const safeName = file.name.replace(/[/\\]/g, "_").trim() || "untitled";
              const mimeType = file.type || "application/octet-stream";

              const [existing] = await conn.query<mysql.RowDataPacket[]>(
                "SELECT id, version FROM workspace_drive_files WHERE id = ? AND owner_mailbox_id = ? LIMIT 1",
                [replaceFileId, mailbox.id]
              );
              if (existing.length === 0) {
                throw new Error("DRIVE_FILE_NOT_FOUND");
              }
              const nextVer = Number(existing[0].version ?? 1) + 1;
              const stored = await putDriveObject(mailbox.domain_id, replaceFileId, nextVer, bytes);
              writtenKeys.push(stored.storageKey);

              await conn.query(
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
              await conn.query(
                `UPDATE workspace_drive_files
                 SET storage_key = ?, size_bytes = ?, sha256 = ?, mime_type = ?, version = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [stored.storageKey, stored.sizeBytes, stored.sha256, mimeType, nextVer, replaceFileId]
              );
              return { id: replaceFileId, version: nextVer, name: safeName };
            }

            const uploaded: { id: string; name: string; size_bytes: number }[] = [];
            for (const file of rawFiles) {
              const bytes = Buffer.from(await file.arrayBuffer());
              const safeName = file.name.replace(/[/\\]/g, "_").trim() || "untitled";
              const mimeType = file.type || "application/octet-stream";
              const fileId = crypto.randomUUID();
              const stored = await putDriveObject(mailbox.domain_id, fileId, 1, bytes);
              writtenKeys.push(stored.storageKey);

              await conn.query(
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
              await conn.query(
                "INSERT INTO workspace_drive_versions (id, file_id, version, storage_key, size_bytes, sha256, uploaded_by) VALUES (?, ?, 1, ?, ?, ?, ?)",
                [crypto.randomUUID(), fileId, stored.storageKey, stored.sizeBytes, stored.sha256, mailbox.id]
              );
              uploaded.push({ id: fileId, name: safeName, size_bytes: stored.sizeBytes });
            }

            if (uploaded.length === 1) {
              return uploaded[0];
            }
            return {
              id: uploaded[0].id,
              name: `${uploaded.length} files`,
              size_bytes: totalIncomingBytes,
              files: uploaded,
            };
          } catch (innerErr) {
            for (const key of writtenKeys) {
              await deleteDriveObject(key).catch(() => {});
            }
            throw innerErr;
          }
        }
      );

      if (!check.ok) {
        return fail(
          "DRIVE_QUOTA_EXCEEDED",
          `Drive storage quota exceeded. Remaining space: ${formatDriveBytes(check.status.remaining_bytes)}, but upload requires ${formatDriveBytes(totalIncomingBytes)}. Delete files permanently or contact your administrator.`,
          413
        );
      }

      return ok({ ...check.result, quota: check.status }, 201);
    } catch (err) {
      if (err instanceof Error && err.message === "DRIVE_FILE_NOT_FOUND") {
        return fail("NOT_FOUND", "File not found.", 404);
      }
      throw err;
    }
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

  if (action === "share_internal") {
    const targetType = body.target_type === "folder" ? "folder" : "file";
    const targetId = typeof body.target_id === "string" ? body.target_id.trim() : "";
    const granteeEmail =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const permission = body.permission === "edit" ? "edit" : "view";

    if (!targetId || !granteeEmail) {
      return fail("VALIDATION_ERROR", "target_id and email are required.", 400);
    }

    const table =
      targetType === "folder" ? "workspace_drive_folders" : "workspace_drive_files";
    const [targetRows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, name FROM ${table} WHERE id = ? AND owner_mailbox_id = ? LIMIT 1`,
      [targetId, mailbox.id]
    );
    if (targetRows.length === 0) {
      return fail("NOT_FOUND", "Target item not found.", 404);
    }

    const [mbRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id, email FROM mailboxes WHERE email = ? AND domain_id = ? AND status = 'active' LIMIT 1",
      [granteeEmail, mailbox.domain_id]
    );
    const grantee = mbRows[0];
    if (!grantee) {
      return fail(
        "INTERNAL_USER_NOT_FOUND",
        "Only active users inside your PingMail application can be added here.",
        404
      );
    }

    const permId = crypto.randomUUID();
    await getPool().query(
      `INSERT IGNORE INTO workspace_drive_permissions
        (id, target_type, target_id, domain_id, grantee_mailbox_id, grantee_email, permission, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        permId,
        targetType,
        targetId,
        mailbox.domain_id,
        String(grantee.id),
        String(grantee.email),
        permission,
        mailbox.id,
      ]
    );

    if (String(grantee.id) !== mailbox.id) {
      await emitWorkspaceNotification({
        mailboxId: String(grantee.id),
        domainId: mailbox.domain_id,
        appKey: "drive",
        eventType: "drive.shared",
        title: `${mailbox.email} shared ${targetType} "${String(targetRows[0].name)}"`,
        linkUrl: "/workspace/drive",
      });
    }

    return ok({ id: permId, email: String(grantee.email), permission }, 201);
  }

  if (action === "revoke_permission") {
    const permId =
      typeof body.permission_id === "string" ? body.permission_id.trim() : "";
    if (!permId) return fail("VALIDATION_ERROR", "permission_id is required.", 400);
    await getPool().query(
      "DELETE FROM workspace_drive_permissions WHERE id = ? AND created_by = ?",
      [permId, mailbox.id]
    );
    return ok({ revoked: permId });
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
