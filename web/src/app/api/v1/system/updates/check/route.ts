import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { requireAdmin } from "@/lib/rbac";
import { isMigrationCompatible, verifyUpdateManifest, type UpdateManifest } from "@/lib/updates";
import type mysql from "mysql2/promise";
import { getPool } from "@/lib/db";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const manifestUrl = process.env.PINGDART_UPDATE_MANIFEST_URL;
  const publicKey = process.env.PINGDART_UPDATE_PUBLIC_KEY;
  if (!manifestUrl || !publicKey) {
    return ok({
      update_available: false,
      current_version: process.env.APP_VERSION ?? "0.1.0",
      reason: "Update manifest URL or public key not configured.",
    });
  }

  try {
    const parsedUrl = new URL(manifestUrl);
    if (parsedUrl.protocol !== "https:") {
      return fail("INSECURE_MANIFEST_URL", "Update manifest URL must use HTTPS.", 400);
    }

    const res = await fetch(manifestUrl, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) {
      return fail("MANIFEST_FETCH_FAILED", `Update server returned ${res.status}.`, 502);
    }
    const manifest = (await res.json()) as UpdateManifest;
    const verification = verifyUpdateManifest(manifest, publicKey);
    if (!verification.valid) {
      return fail("INVALID_MANIFEST", verification.reason ?? "Signature invalid.", 400);
    }

    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1"
    );
    const currentMigration = String(rows[0]?.version ?? "0001_initial_baseline");
    const compatible = isMigrationCompatible(
      currentMigration,
      manifest.min_migration,
      manifest.max_migration
    );

    return ok({
      update_available: manifest.version !== (process.env.APP_VERSION ?? "0.1.0"),
      target_version: manifest.version,
      migration_compatible: compatible,
      images: manifest.images,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Update check failed";
    return fail("UPDATE_CHECK_ERROR", msg, 502);
  }
}
