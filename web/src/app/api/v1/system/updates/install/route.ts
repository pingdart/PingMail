import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";
import { isMigrationCompatible, verifyUpdateManifest, type UpdateManifest } from "@/lib/updates";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: { manifest?: UpdateManifest };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const publicKey = process.env.PINGDART_UPDATE_PUBLIC_KEY;
  if (!body.manifest || !publicKey) {
    return fail(
      "UPDATE_CONFIG_ERROR",
      "Signed manifest and PINGDART_UPDATE_PUBLIC_KEY are required.",
      400
    );
  }

  const verified = verifyUpdateManifest(body.manifest, publicKey);
  if (!verified.valid) {
    return fail("INVALID_MANIFEST", verified.reason ?? "Signature verification failed.", 400);
  }

  const pool = getPool();
  const [[activeRow]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id, state FROM system_updates WHERE state NOT IN ('completed', 'failed') LIMIT 1"
  );
  if (activeRow) {
    return fail("UPDATE_IN_PROGRESS", "An update job is already active.", 409);
  }

  const [migRows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1"
  );
  const currentMigration = String(migRows[0]?.version ?? "0001_initial_baseline");
  if (
    !isMigrationCompatible(
      currentMigration,
      body.manifest.min_migration,
      body.manifest.max_migration
    )
  ) {
    return fail("INCOMPATIBLE_MIGRATION", "Current schema is outside manifest migration range.", 409);
  }

  const updateId = crypto.randomUUID();
  const primaryDigest = Object.values(body.manifest.images)[0] ?? "";

  await pool.query(
    `INSERT INTO system_updates (id, target_version, image_digest, state)
     VALUES (?, ?, ?, 'checking')`,
    [updateId, body.manifest.version, primaryDigest]
  );

  await pool.query(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'system.update.queued', 'system_update', ?, ?)",
    [crypto.randomUUID(), auth.user.id, updateId, JSON.stringify({ target_version: body.manifest.version })]
  );

  return ok({ update_id: updateId, state: "checking", target_version: body.manifest.version }, 202);
}
