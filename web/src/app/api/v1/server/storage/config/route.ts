import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";
import { getInternalApiUrl } from "@/lib/runtime-config";
import { isPublicIp } from "@/lib/ssrf";
import {
  getStorageConfig,
  saveStorageConfig,
  type StorageDriver,
} from "@/lib/storage-settings";

function isValidDriver(val: unknown): val is StorageDriver {
  return (
    val === "local" ||
    val === "aws_s3" ||
    val === "gcs" ||
    val === "pingdart_cloud" ||
    val === "custom_s3"
  );
}

async function probeRemoteEndpoint(endpointUrl: string): Promise<boolean> {
  try {
    const parsed = new URL(endpointUrl);
    const host = parsed.hostname;
    const port = Number(parsed.port || (parsed.protocol === "https:" ? "443" : "80"));
    if (net.isIP(host) === 0) {
      const resolved = await dns.lookup(host);
      if (!isPublicIp(resolved.address) && parsed.hostname !== "127.0.0.1") {
        // Allow explicit local MinIO only if hostname is localhost/127.0.0.1; block RFC1918 DNS rebinding
        if (parsed.hostname !== "localhost") return false;
      }
    }
    return await new Promise((resolve) => {
      const sock = net.createConnection({ host, port, timeout: 1500 });
      sock.on("connect", () => {
        sock.destroy();
        resolve(true);
      });
      sock.on("timeout", () => {
        sock.destroy();
        resolve(false);
      });
      sock.on("error", () => {
        sock.destroy();
        resolve(false);
      });
    });
  } catch {
    return false;
  }
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const cfg = getStorageConfig();
  return ok({
    config: {
      ...cfg,
      secret_key: "",
      has_secret_key: cfg.secret_key.length > 0,
    },
  });
}

export async function PUT(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const current = getStorageConfig();
  const driver: StorageDriver = isValidDriver(body.driver) ? body.driver : current.driver;
  const endpoint =
    typeof body.endpoint === "string" ? body.endpoint.trim() : current.endpoint;
  const bucket = typeof body.bucket === "string" ? body.bucket.trim() : current.bucket;

  if (driver !== "local") {
    if (!bucket) {
      return fail("VALIDATION_ERROR", "Bucket / Container name is required for remote storage.", 400);
    }
    try {
      const parsed = new URL(endpoint);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return fail("VALIDATION_ERROR", "Storage endpoint must use http:// or https://.", 400);
      }
    } catch {
      return fail("VALIDATION_ERROR", "Invalid remote storage endpoint URL.", 400);
    }
  }

  const saved = saveStorageConfig({
    driver,
    disable_local_storage:
      driver === "local"
        ? false
        : typeof body.disable_local_storage === "boolean"
        ? body.disable_local_storage
        : true,
    local_path:
      typeof body.local_path === "string" && body.local_path.trim()
        ? body.local_path.trim()
        : current.local_path,
    endpoint,
    region: typeof body.region === "string" ? body.region.trim() : current.region,
    bucket,
    prefix: typeof body.prefix === "string" ? body.prefix.trim() : current.prefix,
    access_key:
      typeof body.access_key === "string" ? body.access_key.trim() : current.access_key,
    secret_key:
      typeof body.secret_key === "string" && body.secret_key.length > 0
        ? body.secret_key
        : current.secret_key,
  });

  const remoteReachable = driver === "local" ? true : await probeRemoteEndpoint(saved.endpoint);

  // Notify Rust Mail Engine (:8080) of updated primary storage driver
  let syncedToRust = false;
  try {
    const res = await fetch(`${getInternalApiUrl()}/internal/storage/config`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "X-Internal-Secret": process.env.INTERNAL_API_SECRET ?? "",
      },
      body: `${saved.driver}|${saved.disable_local_storage ? "remote_only" : "hybrid"}|${saved.bucket}`,
      signal: AbortSignal.timeout(1200),
    });
    syncedToRust = res.ok;
  } catch {
    syncedToRust = false;
  }

  await getPool()
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'system.storage.updated', 'storage', ?, ?)",
      [
        crypto.randomUUID(),
        auth.user.id,
        saved.driver,
        JSON.stringify({
          driver: saved.driver,
          disable_local_storage: saved.disable_local_storage,
          bucket: saved.bucket,
        }),
      ]
    )
    .catch(() => {});

  return ok({
    saved: true,
    remote_reachable: remoteReachable,
    synced_to_rust: syncedToRust,
    config: {
      ...saved,
      secret_key: "",
      has_secret_key: saved.secret_key.length > 0,
    },
  });
}
