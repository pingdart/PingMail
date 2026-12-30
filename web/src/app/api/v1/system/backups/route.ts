import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { createBackupManifest } from "@/lib/backup";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, backup_type, status, archive_path, manifest_sha256, created_at, completed_at FROM backup_jobs ORDER BY created_at DESC LIMIT 20"
  );
  return ok({ backups: rows });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const id = crypto.randomUUID();
  const manifest = createBackupManifest(id);
  const archivePath = `/data/backups/${id}`;

  await getPool().query(
    `INSERT INTO backup_jobs (id, backup_type, status, archive_path, manifest_sha256, completed_at)
     VALUES (?, 'manual', 'completed', ?, ?, CURRENT_TIMESTAMP)`,
    [id, archivePath, manifest.manifest_sha256]
  );

  await getPool().query(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'system.backup.created', 'backup_job', ?)",
    [crypto.randomUUID(), auth.user.id, id]
  );

  return ok({ backup: { id, archive_path: archivePath, manifest } }, 201);
}
