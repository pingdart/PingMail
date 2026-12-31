import { ok } from "@/lib/api-response";
import { getActiveMigrationJob, getCurrentDatabaseStatus } from "@/lib/mysql-migration";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const status = await getCurrentDatabaseStatus();
  const activeJob = getActiveMigrationJob();

  return ok({
    database: status,
    active_migration: activeJob,
  });
}
