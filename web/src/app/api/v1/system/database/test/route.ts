import crypto from "node:crypto";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { testMysqlConnection, validateMysqlInput } from "@/lib/mysql-migration";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdmin } from "@/lib/rbac";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const rl = checkRateLimit(`mysql-test:${auth.user.id}`, 30, 15 * 60 * 1000);
  if (!rl.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many connection test attempts. Try again in ${rl.retryAfterSeconds}s.`,
      429
    );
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

  const result = await testMysqlConnection(validated.input);

  await getPool()
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details) VALUES (?, ?, 'system.database.mysql_tested', 'database', ?, ?)",
      [
        crypto.randomUUID(),
        auth.user.id,
        validated.input.database,
        JSON.stringify({
          host: validated.input.host,
          port: validated.input.port,
          ssl: validated.input.ssl,
          ok: result.ok,
          reachable: result.reachable,
          has_conflicts: result.hasConflicts,
        }),
      ]
    )
    .catch(() => {});

  return ok({ test: result });
}
