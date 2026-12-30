import { fail, ok } from "@/lib/api-response";
import { generateAndPersistDnsRecords } from "@/lib/dns-records";
import { requireAdmin } from "@/lib/rbac";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const result = await generateAndPersistDnsRecords(id);
  if (!result) {
    return fail("NOT_FOUND", "Domain not found.", 404);
  }

  return ok({
    domain: result.domain.domain,
    records: result.records,
  });
}
