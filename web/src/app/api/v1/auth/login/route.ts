import { NextResponse } from "next/server";
import type mysql from "mysql2/promise";
import { fail } from "@/lib/api-response";
import { createSession, SESSION_COOKIE_NAME, verifyPassword } from "@/lib/auth";
import { getPool } from "@/lib/db";

export async function POST(req: Request) {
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

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, email, display_name, password_hash, status FROM users WHERE email = ? LIMIT 1",
    [email]
  );

  const user = rows[0];
  if (!user || user.status !== "active") {
    return fail("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const valid = await verifyPassword(String(user.password_hash), password);
  if (!valid) {
    return fail("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const { rawToken, expiresAt } = await createSession(String(user.id));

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
