import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type mysql from "mysql2/promise";
import { fail } from "@/lib/api-response";
import { verifyPassword } from "@/lib/crypto";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { createMailboxSession, MAILBOX_COOKIE_NAME } from "@/lib/mailbox-auth";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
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
  const rl = checkRateLimit(`webmail:${clientIp}:${email}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return fail("RATE_LIMITED", `Too many attempts. Try again in ${rl.retryAfterSeconds}s.`, 429);
  }

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT m.id, m.email, m.display_name, m.password_hash, m.credential_version, m.status, d.status AS domain_status
     FROM mailboxes m
     JOIN domains d ON d.id = m.domain_id
     WHERE m.email = ?
     LIMIT 1`,
    [email]
  );

  const mb = rows[0];
  if (!mb || mb.status !== "active" || mb.domain_status === "suspended") {
    await getPool()
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, NULL, 'webmail.login.failed', 'mailbox', ?, ?)",
        [crypto.randomUUID(), email, JSON.stringify({ ip: clientIp, reason: "not_found_or_inactive" })]
      )
      .catch(() => {});
    return fail("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const okPass = await verifyPassword(String(mb.password_hash), password);
  if (!okPass) {
    await getPool()
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'webmail.login.failed', 'mailbox', ?, ?)",
        [crypto.randomUUID(), String(mb.id), email, JSON.stringify({ ip: clientIp, reason: "invalid_password" })]
      )
      .catch(() => {});
    return fail("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const { rawToken, expiresAt } = await createMailboxSession(
    String(mb.id),
    Number(mb.credential_version ?? 1),
    {
      userAgent: req.headers.get("user-agent") ?? "",
      ipAddress: clientIp,
    }
  );

  await getPool().query(
    "UPDATE mailbox_usage SET last_login_at = CURRENT_TIMESTAMP WHERE mailbox_id = ?",
    [mb.id]
  );

  await getPool()
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'webmail.login.success', 'mailbox', ?, ?)",
      [crypto.randomUUID(), String(mb.id), String(mb.id), JSON.stringify({ email: String(mb.email), ip: clientIp })]
    )
    .catch(() => {});

  const res = NextResponse.json({
    success: true,
    data: {
      mailbox: {
        id: String(mb.id),
        email: String(mb.email),
        display_name: String(mb.display_name),
      },
    },
  });

  res.cookies.set(MAILBOX_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
    path: "/",
  });

  return res;
}
