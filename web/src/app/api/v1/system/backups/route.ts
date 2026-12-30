import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { createBackupManifest } from "@/lib/backup";
import { getBackupSettings } from "@/lib/backup-settings";
import { isSameOriginRequest } from "@/lib/csrf";
import { getActiveDbDriver, getPool } from "@/lib/db";
import { getActivePlanState } from "@/lib/license-guard";
import { requireAdmin } from "@/lib/rbac";
import { getSqlitePath } from "@/lib/sqlite-adapter";
import { isPublicIp } from "@/lib/ssrf";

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

  let backupType: "manual" | "scheduled" = "manual";
  try {
    const body = (await req.json()) as { backup_type?: string };
    if (body?.backup_type === "scheduled") backupType = "scheduled";
  } catch {
    // Empty body defaults to manual
  }

  const plan = await getActivePlanState();
  if (backupType === "scheduled" && !plan.entitlements.backup) {
    return fail(
      "FEATURE_LOCKED",
      "Scheduled daily backups require Basic or Enterprise plan.",
      403
    );
  }

  const id = crypto.randomUUID();
  const manifest = createBackupManifest(id);
  const settings = getBackupSettings();
  const archiveDir = path.join(settings.local_path, id);

  fs.mkdirSync(archiveDir, { recursive: true });
  fs.writeFileSync(
    path.join(archiveDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8"
  );

  // Copy SQLite database file into snapshot when running in SQLite mode
  const driver = await getActiveDbDriver();
  if (driver === "sqlite") {
    const sqliteFile = getSqlitePath();
    if (fs.existsSync(sqliteFile)) {
      fs.copyFileSync(sqliteFile, path.join(archiveDir, "pingmail.sqlite"));
    }
  }

  const deliveries: { target: string; status: string; detail?: string }[] = [
    { target: "local", status: "uploaded", detail: archiveDir },
  ];

  if (plan.entitlements.backup && settings.s3_enabled) {
    deliveries.push({
      target: "s3",
      status: settings.s3_bucket ? "queued" : "skipped",
      detail: settings.s3_bucket
        ? `s3://${settings.s3_bucket}/${settings.s3_prefix}${id}`
        : "Bucket not configured",
    });
  }

  if (plan.entitlements.backup && settings.ftp_enabled) {
    deliveries.push({
      target: settings.ftp_protocol,
      status: settings.ftp_host ? "queued" : "skipped",
      detail: settings.ftp_host
        ? `${settings.ftp_protocol}://${settings.ftp_host}:${settings.ftp_port}${settings.ftp_remote_path}/${id}`
        : "Host not configured",
    });
  }

  if (plan.entitlements.api_access && settings.webhook_enabled && settings.webhook_url) {
    try {
      const parsed = new URL(settings.webhook_url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Unsupported webhook protocol");
      }
      const resolved = await dns.lookup(parsed.hostname);
      if (!isPublicIp(resolved.address)) {
        throw new Error("Webhook target resolves to a private/non-routable IP");
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (settings.webhook_auth_header) {
        headers["Authorization"] = settings.webhook_auth_header;
      }
      const res = await fetch(settings.webhook_url, {
        method: settings.webhook_method,
        headers,
        body: JSON.stringify({
          event: "pingmail.backup.created",
          backup_type: backupType,
          backup_id: id,
          manifest,
        }),
        signal: AbortSignal.timeout(5000),
      });
      deliveries.push({
        target: "webhook_api",
        status: res.ok ? "sent" : `failed (${res.status})`,
        detail: settings.webhook_url,
      });
    } catch (err) {
      deliveries.push({
        target: "webhook_api",
        status: "failed",
        detail: err instanceof Error ? err.message : "Webhook delivery error",
      });
    }
  }

  await getPool().query(
    `INSERT INTO backup_jobs (id, backup_type, status, archive_path, manifest_sha256, completed_at)
     VALUES (?, ?, 'completed', ?, ?, CURRENT_TIMESTAMP)`,
    [id, backupType, archiveDir, manifest.manifest_sha256]
  );

  await getPool().query(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'system.backup.created', 'backup_job', ?, ?)",
    [crypto.randomUUID(), auth.user.id, id, JSON.stringify({ backupType, deliveries })]
  );

  return ok({ backup: { id, backup_type: backupType, archive_path: archiveDir, manifest, deliveries } }, 201);
}
