import { ok } from "@/lib/api-response";

export async function GET() {
  return ok({
    current_version: process.env.APP_VERSION ?? "0.1.0",
    latest_version: process.env.APP_VERSION ?? "0.1.0",
    update_available: false,
    migration_compatible: true,
    state: "idle",
  });
}
