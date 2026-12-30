import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { getActivePlanState } from "@/lib/license-guard";
import { requireAdmin } from "@/lib/rbac";

interface StoredApiKey {
  id: string;
  name: string;
  prefix: string;
  key_hash: string;
  created_at: string;
}

async function readKeys(): Promise<StoredApiKey[]> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT setting_value FROM server_settings WHERE setting_key = 'api_keys_json' LIMIT 1"
  );
  try {
    return rows[0]?.setting_value
      ? (JSON.parse(String(rows[0].setting_value)) as StoredApiKey[])
      : [];
  } catch {
    return [];
  }
}

async function writeKeys(keys: StoredApiKey[]): Promise<void> {
  await getPool().query(
    `INSERT INTO server_settings (setting_key, setting_value) VALUES ('api_keys_json', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [JSON.stringify(keys)]
  );
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const [keys, plan] = await Promise.all([readKeys(), getActivePlanState()]);
  return ok({
    api_access: Boolean(plan.entitlements.api_access),
    edition: plan.edition,
    keys: keys.map((k) => ({
      id: k.id,
      name: k.name,
      prefix: k.prefix,
      created_at: k.created_at,
    })),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const plan = await getActivePlanState();
  if (!plan.entitlements.api_access) {
    return fail(
      "FEATURE_LOCKED",
      "REST API & Webhook keys require Basic or Enterprise plan.",
      403
    );
  }

  let body: { name?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Invalid JSON.", 400);
  }

  const name = (body.name ?? "").trim();
  if (!name) return fail("VALIDATION_ERROR", "API key name is required.", 400);

  const rawKey = `pm_live_${crypto.randomBytes(24).toString("hex")}`;
  const keyHash = crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
  const entry: StoredApiKey = {
    id: crypto.randomUUID(),
    name,
    prefix: rawKey.slice(0, 14),
    key_hash: keyHash,
    created_at: new Date().toISOString(),
  };

  const keys = await readKeys();
  keys.unshift(entry);
  await writeKeys(keys);

  await getPool()
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'api_key.created', 'api_key', ?)",
      [crypto.randomUUID(), auth.user.id, entry.id]
    )
    .catch(() => {});

  return ok({ key: { id: entry.id, name: entry.name, prefix: entry.prefix, raw_key: rawKey } }, 201);
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) return fail("VALIDATION_ERROR", "id is required.", 400);

  const keys = await readKeys();
  await writeKeys(keys.filter((k) => k.id !== id));
  return ok({ deleted: true });
}
