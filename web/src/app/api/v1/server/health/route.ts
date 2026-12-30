import { ok } from "@/lib/api-response";

export async function GET() {
  const internalUrl = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:8080";
  let engineStatus = "unreachable";

  try {
    const res = await fetch(`${internalUrl}/internal/health`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    engineStatus = res.ok ? "healthy" : `degraded (${res.status})`;
  } catch {
    engineStatus = "unreachable";
  }

  return ok({
    control_plane: "healthy",
    mail_engine: engineStatus,
    version: process.env.APP_VERSION ?? "0.1.0",
  });
}
