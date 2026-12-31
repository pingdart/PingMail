import crypto from "node:crypto";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getActiveDbDriver, getPool } from "@/lib/db";
import {
  getActiveMigrationJob,
  getMigrationJob,
  startMigrationJob,
  validateMysqlInput,
  verifyTestToken,
} from "@/lib/mysql-migration";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdmin } from "@/lib/rbac";

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get("jobId");
  const job = jobId ? getMigrationJob(jobId) : getActiveMigrationJob();

  if (!job) {
    return fail("NOT_FOUND", "Migration job not found.", 404);
  }

  return ok({ job });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const rl = checkRateLimit(`mysql-migrate:${auth.user.id}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many migration attempts. Try again in ${rl.retryAfterSeconds}s.`,
      429
    );
  }

  const activeDriver = await getActiveDbDriver(true);
  if (activeDriver === "mysql") {
    return fail("ALREADY_ON_MYSQL", "The application is already running on MySQL.", 409);
  }

  const running = getActiveMigrationJob();
  if (running && running.status === "running") {
    return fail("MIGRATION_IN_PROGRESS", "A database migration is already in progress.", 409);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const validated = validateMysqlInput({
    host: typeof body.host === "string" ? body.host : "",
    port: Number(body.port ?? 3306),
    database: typeof body.database === "string" ? body.database : "",
    user: typeof body.user === "string" ? body.user : "",
    password: typeof body.password === "string" ? body.password : "",
    ssl: Boolean(body.ssl),
  });

  if (!validated.valid || !validated.input) {
    return fail("VALIDATION_ERROR", validated.error ?? "Invalid MySQL connection settings.", 400);
  }

  const testToken = typeof body.test_token === "string" ? body.test_token : "";
  if (!testToken || !verifyTestToken(testToken, validated.input)) {
    return fail(
      "TEST_REQUIRED",
      "Please run and pass Test Connection with these exact MySQL settings before migrating.",
      400
    );
  }

  const allowOverwrite = Boolean(body.allow_overwrite);

  try {
    const job = startMigrationJob({
      input: validated.input,
      allowOverwrite,
      actorId: auth.user.id,
    });
    await getPool()
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'system.database.migration.started', 'database', ?, ?)",
        [
          crypto.randomUUID(),
          auth.user.id,
          validated.input.database,
          JSON.stringify({ host: validated.input.host, port: validated.input.port, database: validated.input.database }),
        ]
      )
      .catch(() => {});
    return ok({ job }, 202);
  } catch (err) {
    return fail(
      "MIGRATION_ERROR",
      err instanceof Error ? err.message : "Failed to start migration.",
      409
    );
  }
}
