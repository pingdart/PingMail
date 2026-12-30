import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";
import { getInternalApiUrl } from "@/lib/runtime-config";

export interface IpRule {
  id: string;
  ip: string;
  mode: "allow" | "block";
  reason: string;
  created_at: string;
}

async function readRules(): Promise<IpRule[]> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT setting_value FROM server_settings WHERE setting_key = 'security_ip_rules' LIMIT 1"
  );
  try {
    return rows[0]?.setting_value ? (JSON.parse(String(rows[0].setting_value)) as IpRule[]) : [];
  } catch {
    return [];
  }
}

async function writeRules(rules: IpRule[]): Promise<void> {
  await getPool().query(
    `INSERT INTO server_settings (setting_key, setting_value) VALUES ('security_ip_rules', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [JSON.stringify(rules)]
  );
}

async function syncRulesToRust(rules: IpRule[]): Promise<boolean> {
  const internalUrl = getInternalApiUrl();
  const secret = process.env.INTERNAL_API_SECRET ?? "";
  const payload = rules.map((r) => `${r.mode}|${r.ip}`).join("\n");
  try {
    const res = await fetch(`${internalUrl}/internal/security/rules`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "X-Internal-Secret": secret,
      },
      body: payload,
      signal: AbortSignal.timeout(1200),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function fetchRustSecurityStatus(): Promise<Record<string, unknown> | null> {
  const internalUrl = getInternalApiUrl();
  const secret = process.env.INTERNAL_API_SECRET ?? "";
  try {
    const res = await fetch(`${internalUrl}/internal/security/status`, {
      headers: { "X-Internal-Secret": secret },
      signal: AbortSignal.timeout(1200),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { success?: boolean; data?: Record<string, unknown> };
    return body.success && body.data ? body.data : null;
  } catch {
    return null;
  }
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const [rules, [events], rustSecurity] = await Promise.all([
    readRules(),
    getPool().query<mysql.RowDataPacket[]>(
      "SELECT id, action, target_id, created_at FROM audit_logs WHERE action LIKE 'auth.%' OR action LIKE 'security.%' ORDER BY created_at DESC LIMIT 20"
    ),
    fetchRustSecurityStatus(),
  ]);

  return ok({ rules, events, rust_security: rustSecurity });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: { ip?: string; mode?: "allow" | "block"; reason?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Invalid JSON.", 400);
  }

  const ip = (body.ip ?? "").trim();
  const mode = body.mode === "allow" ? "allow" : "block";
  if (!ip) return fail("VALIDATION_ERROR", "IP or CIDR is required.", 400);

  const rules = await readRules();
  const rule: IpRule = {
    id: crypto.randomUUID(),
    ip,
    mode,
    reason: (body.reason ?? "").trim() || "Manual rule",
    created_at: new Date().toISOString(),
  };
  rules.unshift(rule);
  await writeRules(rules);
  const syncedToRust = await syncRulesToRust(rules);

  await getPool()
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'security.ip_rule.added', 'ip_rule', ?)",
      [crypto.randomUUID(), auth.user.id, ip]
    )
    .catch(() => {});

  return ok({ rule, synced_to_rust: syncedToRust }, 201);
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) return fail("VALIDATION_ERROR", "id is required.", 400);

  const rules = await readRules();
  const filtered = rules.filter((r) => r.id !== id);
  await writeRules(filtered);
  const syncedToRust = await syncRulesToRust(filtered);
  return ok({ deleted: true, synced_to_rust: syncedToRust });
}
