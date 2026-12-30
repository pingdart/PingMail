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
    action?: "create" | "revoke_session" | "toggle_status" | "change_role" | "reset_password";
    user_id?: string;
    email?: string;
    display_name?: string;
    password?: string;
    role?: string;
    status?: "active" | "suspended";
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
    await pool
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'admin.session.revoked', 'user_session', ?)",
        [crypto.randomUUID(), auth.user.id, body.session_id]
      )
      .catch(() => {});
    return ok({ revoked: true });
  }

  if (body.action === "toggle_status" && body.user_id) {
    if (body.user_id === auth.user.id) {
      return fail("SELF_ACTION_BLOCKED", "You cannot suspend your own account.", 409);
    }
    const nextStatus = body.status === "suspended" ? "suspended" : "active";
    await pool.query("UPDATE users SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [
      nextStatus,
      body.user_id,
    ]);
    if (nextStatus === "suspended") {
      await pool.query(
        "UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL",
        [body.user_id]
      );
    }
    await pool
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, ?, 'user', ?)",
        [crypto.randomUUID(), auth.user.id, `admin.user.${nextStatus}`, body.user_id]
      )
      .catch(() => {});
    return ok({ updated: true });
  }

  if (body.action === "reset_password" && body.user_id) {
    const newPw = body.password ?? "";
    if (newPw.length < 12) {
      return fail("VALIDATION_ERROR", "Password must be at least 12 characters.", 400);
    }
    const newHash = await hashPassword(newPw);
    await pool.query(
      "UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [newHash, body.user_id]
    );
    await pool.query(
      "UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL",
      [body.user_id]
    );
    await pool
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'admin.password.reset', 'user', ?)",
        [crypto.randomUUID(), auth.user.id, body.user_id]
      )
      .catch(() => {});
    return ok({ reset: true });
  }

  if (body.action === "change_role" && body.user_id) {
    const nextRole =
      body.role === "domain_admin" || body.role === "readonly" ? body.role : "admin";
    await pool.query(
      "INSERT INTO roles (id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)",
      [crypto.randomUUID(), nextRole]
    );
    const [[roleRow]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT id FROM roles WHERE name = ? LIMIT 1",
      [nextRole]
    );
    await pool.query("DELETE FROM user_roles WHERE user_id = ?", [body.user_id]);
    await pool.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [
      body.user_id,
      String(roleRow.id),
    ]);
    await pool
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'admin.role.updated', 'user', ?)",
        [crypto.randomUUID(), auth.user.id, body.user_id]
      )
      .catch(() => {});
    return ok({ updated: true });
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
