import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type mysql from "mysql2/promise";
import { fail } from "@/lib/api-response";
import { createSession, SESSION_COOKIE_NAME, verifyPassword } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin login request rejected.", 403);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return fail("VALIDATION_ERROR", "Email and password are required.", 400);
  }

  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const rl = checkRateLimit(`login:${clientIp}:${email}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many login attempts. Try again in ${rl.retryAfterSeconds}s.`,
      429
    );
  }

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id, email, display_name, password_hash, status FROM users WHERE email = ? LIMIT 1",
    [email]
  );

  const user = rows[0];
  if (!user || user.status !== "active") {
    return fail("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const valid = await verifyPassword(String(user.password_hash), password);
  if (!valid) {
    await pool
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'auth.login.failed', 'user', ?)",
        [crypto.randomUUID(), String(user.id), String(user.id)]
      )
      .catch(() => {});
    return fail("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const { rawToken, expiresAt } = await createSession(String(user.id));

  await pool
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'auth.login.success', 'user', ?)",
      [crypto.randomUUID(), String(user.id), String(user.id)]
    )
    .catch(() => {});

  const res = NextResponse.json({
    success: true,
    data: {
      user: {
        id: String(user.id),
        email: String(user.email),
        display_name: String(user.display_name),
      },
    },
  });

  res.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
    path: "/",
  });

  return res;
}
