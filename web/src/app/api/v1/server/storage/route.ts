import fs from "node:fs";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";
import { getInternalApiUrl } from "@/lib/runtime-config";
import { getStorageConfig } from "@/lib/storage-settings";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  try {
    const storagePath = process.env.MAIL_STORAGE_PATH ?? process.cwd();
    const resolvedPath = fs.existsSync(storagePath) ? storagePath : path.resolve(process.cwd());
    const stats = fs.statfsSync(resolvedPath);
    const blockSize = Number(stats.bsize);
    const totalBytes = Number(stats.blocks) * blockSize;
    const freeBytes = Number(stats.bfree) * blockSize;
    const availableBytes = Number(stats.bavail) * blockSize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);

    const pool = getPool();
    const [[mbAgg]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS count, COALESCE(SUM(quota_mb), 0) AS allocated_mb FROM mailboxes"
    );
    const [[usageAgg]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COALESCE(SUM(used_bytes), 0) AS used_bytes, COALESCE(SUM(message_count), 0) AS message_count FROM mailbox_usage"
    );

    let rustEngineStatus = "unreachable";
    const internalUrl = getInternalApiUrl();
    try {
      const res = await fetch(`${internalUrl}/internal/health`, {
        signal: AbortSignal.timeout(1200),
        cache: "no-store",
      });
      rustEngineStatus = res.ok ? "healthy" : `degraded (${res.status})`;
    } catch {
      rustEngineStatus = "unreachable";
    }

    const storageCfg = getStorageConfig();

    return ok({
      disk: {
        path: resolvedPath,
        total_bytes: totalBytes,
        free_bytes: freeBytes,
        available_bytes: availableBytes,
        used_bytes: usedBytes,
      },
      storage_backend: {
        driver: storageCfg.driver,
        disable_local_storage: storageCfg.disable_local_storage,
        bucket: storageCfg.bucket,
        endpoint: storageCfg.endpoint,
      },
      mailboxes: {
        count: Number(mbAgg?.count ?? 0),
        allocated_mb: Number(mbAgg?.allocated_mb ?? 0),
        used_bytes: Number(usageAgg?.used_bytes ?? 0),
        message_count: Number(usageAgg?.message_count ?? 0),
      },
      rust_engine: {
        status: rustEngineStatus,
        url: internalUrl,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to inspect storage";
    return fail("STORAGE_INFO_ERROR", message, 500);
  }
}
