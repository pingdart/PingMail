import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { hashPassword } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const [users] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT u.id, u.email, u.display_name, u.status, u.created_at,
            GROUP_CONCAT(r.name) AS roles
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     GROUP BY u.id
     ORDER BY u.created_at DESC`
  );

  const [sessions] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT s.id, s.user_id, u.email, s.expires_at, s.created_at
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP
     ORDER BY s.created_at DESC LIMIT 20`
  );

  return ok({ admins: users, sessions });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: {
    action?: "create" | "revoke_session";
    email?: string;
    display_name?: string;
    password?: string;
    role?: string;
    session_id?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Invalid JSON.", 400);
  }

  const pool = getPool();
  if (body.action === "revoke_session" && body.session_id) {
    await pool.query(
      "UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = ?",
      [body.session_id]
    );
    return ok({ revoked: true });
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const displayName = (body.display_name ?? "Administrator").trim();
  const password = body.password ?? "";
  const roleName =
    body.role === "domain_admin" || body.role === "readonly" ? body.role : "admin";

  if (!email.includes("@") || password.length < 12) {
    return fail("VALIDATION_ERROR", "Valid email and 12+ char password required.", 400);
  }

  const [[existing]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id FROM users WHERE email = ? LIMIT 1",
    [email]
  );
  if (existing) return fail("USER_EXISTS", "Administrator email already exists.", 409);

  const roleId = crypto.randomUUID();
  await pool.query(
    "INSERT INTO roles (id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)",
    [roleId, roleName]
  );
  const [[roleRow]] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id FROM roles WHERE name = ? LIMIT 1",
    [roleName]
  );

  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(password);
  await pool.query(
    "INSERT INTO users (id, email, display_name, password_hash, status) VALUES (?, ?, ?, ?, 'active')",
    [userId, email, displayName, passwordHash]
  );
  await pool.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [
    userId,
    String(roleRow.id),
  ]);

  await pool
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'admin.user.created', 'user', ?)",
      [crypto.randomUUID(), auth.user.id, userId]
    )
    .catch(() => {});

  return ok({ created: { id: userId, email, display_name: displayName, role: roleName } }, 201);
}
