import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";
import { parseUniversalBackup } from "@/lib/universal-import";

const MAIL_BLOB_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);
const IMPORT_TMP_ROOT = path.resolve(
  process.env.IMPORT_TMP_DIR ?? path.join(os.tmpdir(), "pingmail-imports")
);
const MAX_IMPORT_UPLOAD_BYTES = 100 * 1024 * 1024;

function stagedPathForJob(jobId: string): string {
  const clean = jobId.replace(/[^a-z0-9-]/gi, "");
  return path.join(IMPORT_TMP_ROOT, `${clean}.bin`);
}

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, source_type, detected_format, filename, file_size_bytes, status,
            total_messages, imported_count, skipped_count, duplicate_count, failed_count,
            attachments_count, created_at, completed_at
     FROM workspace_import_jobs
     WHERE mailbox_id = ?
     ORDER BY created_at DESC
     LIMIT 20`,
    [auth.mailbox.id]
  );

  return ok({
    jobs: rows.map((r) => ({
      id: String(r.id),
      source_type: String(r.source_type),
      detected_format: String(r.detected_format),
      filename: String(r.filename),
      file_size_bytes: Number(r.file_size_bytes ?? 0),
      status: String(r.status),
      total_messages: Number(r.total_messages ?? 0),
      imported_count: Number(r.imported_count ?? 0),
      skipped_count: Number(r.skipped_count ?? 0),
      duplicate_count: Number(r.duplicate_count ?? 0),
      failed_count: Number(r.failed_count ?? 0),
      attachments_count: Number(r.attachments_count ?? 0),
      created_at: String(r.created_at),
      completed_at: r.completed_at ? String(r.completed_at) : null,
    })),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireMailbox();
  if (auth.response) return auth.response;
  const { mailbox } = auth;

  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData();
    const file = fd.get("file");
    const sourceType =
      typeof fd.get("source_type") === "string"
        ? String(fd.get("source_type")).trim()
        : "auto";
    if (!(file instanceof File)) {
      return fail("VALIDATION_ERROR", "Upload file is required.", 400);
    }
    if (file.size > MAX_IMPORT_UPLOAD_BYTES) {
      return fail("FILE_TOO_LARGE", "Import archive exceeds 100 MB limit.", 413);
    }

    const buf = Buffer.from(await file.arrayBuffer());
    let parsed: ReturnType<typeof parseUniversalBackup>;
    try {
      parsed = parseUniversalBackup(buf, file.name);
    } catch (err) {
      return fail(
        "UNSAFE_OR_CORRUPT_ARCHIVE",
        err instanceof Error ? err.message : "Failed to inspect archive.",
        400
      );
    }

    const jobId = crypto.randomUUID();
    await fs.mkdir(IMPORT_TMP_ROOT, { recursive: true });
    await fs.writeFile(stagedPathForJob(jobId), buf);

    await getPool().query(
      `INSERT INTO workspace_import_jobs
        (id, mailbox_id, domain_id, source_type, detected_format, filename, file_size_bytes, preview_json, status, total_messages, attachments_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'preview', ?, ?)`,
      [
        jobId,
        mailbox.id,
        mailbox.domain_id,
        sourceType,
        parsed.preview.detected_format,
        file.name.slice(0, 255),
        buf.length,
        JSON.stringify(parsed.preview),
        parsed.preview.total_messages,
        parsed.preview.attachments_count,
      ]
    );

    return ok({ job_id: jobId, filename: file.name, preview: parsed.preview }, 201);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const jobId = typeof body.job_id === "string" ? body.job_id.trim() : "";
  if (!jobId) return fail("VALIDATION_ERROR", "job_id is required.", 400);

  const [jobRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, filename, detected_format, status FROM workspace_import_jobs WHERE id = ? AND mailbox_id = ? LIMIT 1",
    [jobId, mailbox.id]
  );
  const job = jobRows[0];
  if (!job) return fail("NOT_FOUND", "Import job not found.", 404);

  const options = (body.options as Record<string, unknown> | undefined) ?? {};
  const preserveFolders = options.preserve_folders !== false;
  const skipDuplicates = options.skip_duplicates !== false;
  const importFlags = options.import_flags !== false;

  const stagedPath = stagedPathForJob(jobId);
  let buf: Buffer;
  try {
    buf = await fs.readFile(stagedPath);
  } catch {
    return fail("STAGED_FILE_EXPIRED", "Staged upload expired; please upload again.", 410);
  }

  await getPool().query(
    "UPDATE workspace_import_jobs SET status = 'processing', options_json = ? WHERE id = ?",
    [JSON.stringify(options), jobId]
  );

  let imported = 0;
  let duplicates = 0;
  let skipped = 0;
  let failed = 0;
  let attachmentsTotal = 0;
  const errors: string[] = [];

  try {
    const parsed = parseUniversalBackup(buf, String(job.filename));
    if (!parsed.preview.supported_for_direct_import) {
      throw new Error(parsed.preview.warning ?? "Format is not supported for direct import.");
    }

    const [folderRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id, name, uid_next FROM mail_folders WHERE mailbox_id = ?",
      [mailbox.id]
    );
    const [maxUidRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT folder_id, COALESCE(MAX(imap_uid), 0) AS max_uid FROM messages WHERE mailbox_id = ? GROUP BY folder_id",
      [mailbox.id]
    );
    const maxUidMap = new Map<string, number>();
    for (const r of maxUidRows) {
      maxUidMap.set(String(r.folder_id), Number(r.max_uid ?? 0));
    }
    const folderMap = new Map<string, { id: string; uid_next: number }>();
    for (const f of folderRows) {
      const fid = String(f.id);
      folderMap.set(String(f.name).toUpperCase(), {
        id: fid,
        uid_next: Math.max(Number(f.uid_next ?? 1), (maxUidMap.get(fid) ?? 0) + 1),
      });
    }
    const inbox = folderMap.get("INBOX") ?? folderMap.values().next().value;
    if (!inbox) throw new Error("Destination INBOX folder not found.");

    for (const msg of parsed.messages) {
      try {
        if (skipDuplicates) {
          const [dup] = await getPool().query<mysql.RowDataPacket[]>(
            `SELECT m.id
             FROM messages m
             JOIN mail_folders f ON f.id = m.folder_id
             WHERE m.mailbox_id = ? AND m.message_id_header = ? AND f.name != 'Trash'
             LIMIT 1`,
            [mailbox.id, msg.messageId]
          );
          if (dup.length > 0) {
            duplicates++;
            continue;
          }
        }

        const targetFolder =
          (preserveFolders ? folderMap.get(msg.folder.toUpperCase()) : null) ?? inbox;
        const msgId = crypto.randomUUID();
        const uid = targetFolder.uid_next++;
        const blobDir = path.join(MAIL_BLOB_ROOT, mailbox.id);
        await fs.mkdir(blobDir, { recursive: true });
        const blobPath = path.join(blobDir, `${msgId}.eml`);
        await fs.writeFile(blobPath, msg.raw, "utf8");

        await getPool().query(
          `INSERT INTO messages
            (id, mailbox_id, folder_id, imap_uid, message_id_header, trace_id, from_addr, subject, snippet, blob_path, size_bytes, is_read, is_starred)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            msgId,
            mailbox.id,
            targetFolder.id,
            uid,
            msg.messageId,
            crypto.randomUUID(),
            msg.from,
            msg.subject,
            msg.snippet,
            blobPath,
            Buffer.byteLength(msg.raw, "utf8"),
            importFlags ? msg.isRead : false,
            importFlags ? msg.isStarred : false,
          ]
        );
        await getPool().query("UPDATE mail_folders SET uid_next = ? WHERE id = ?", [
          targetFolder.uid_next,
          targetFolder.id,
        ]);
        imported++;
        attachmentsTotal += msg.attachmentCount;
      } catch (err) {
        failed++;
        if (errors.length < 20) {
          errors.push(err instanceof Error ? err.message : "Message import error");
        }
      }
    }

    await getPool().query(
      `UPDATE workspace_import_jobs
       SET status = 'completed',
           imported_count = ?,
           skipped_count = ?,
           duplicate_count = ?,
           failed_count = ?,
           attachments_count = ?,
           error_report_json = ?,
           completed_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [imported, skipped, duplicates, failed, attachmentsTotal, JSON.stringify(errors), jobId]
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Import failed";
    await getPool().query(
      "UPDATE workspace_import_jobs SET status = 'failed', error_report_json = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?",
      [JSON.stringify([message]), jobId]
    );
    return fail("IMPORT_FAILED", message, 400);
  } finally {
    await fs.unlink(stagedPath).catch(() => undefined);
  }

  return ok({
    job_id: jobId,
    status: "completed",
    imported_count: imported,
    duplicate_count: duplicates,
    skipped_count: skipped,
    failed_count: failed,
    attachments_count: attachmentsTotal,
    errors,
  });
}
