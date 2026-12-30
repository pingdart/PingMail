import { fail, ok } from "@/lib/api-response";
import { listDkimKeys } from "@/lib/dkim";
import { getDomainById } from "@/lib/domains";
import { requireAdmin } from "@/lib/rbac";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const domain = await getDomainById(id);
  if (!domain) {
    return fail("NOT_FOUND", "Domain not found.", 404);
  }

  const keys = await listDkimKeys(id);
  return ok({ domain_id: id, keys });
}
