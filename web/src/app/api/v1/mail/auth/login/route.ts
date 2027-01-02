import { NextResponse } from "next/server";
import { fail } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import {
  extractJwtClaims,
  extractTokenFromLoginResponse,
  mailforgeFetch,
  MF_MAIL_TOKEN_COOKIE,
  MF_MAIL_USER_COOKIE,
  type MailforgeUser,
} from "@/lib/mailforge-client";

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

  const mfRes = await mailforgeFetch("/auth/login", {
    method: "POST",
    body: { email, password },
  });

  if (!mfRes.ok) {
    return fail(
      mfRes.status === 401 ? "INVALID_CREDENTIALS" : "AUTH_FAILED",
      mfRes.errorMessage ?? "Invalid email or password.",
      mfRes.status === 503 ? 503 : 401
    );
  }

  const extracted = extractTokenFromLoginResponse(mfRes.raw);
  if (!extracted) {
    return fail("AUTH_FAILED", "MailForge login did not return an access token.", 502);
  }

  const claims = extractJwtClaims(extracted.token);
  const rawUser = extracted.user;
  const mailboxUser: MailforgeUser = {
    id: String(rawUser.id ?? claims.sub ?? claims.user_id ?? email),
    email: String(rawUser.email ?? claims.email ?? email),
    display_name: String(
      rawUser.display_name ?? rawUser.name ?? claims.name ?? email.split("@")[0] ?? "User"
    ),
    tenant_id:
      typeof rawUser.tenant_id === "string"
        ? rawUser.tenant_id
        : typeof claims.tenant_id === "string"
          ? claims.tenant_id
          : undefined,
    roles: Array.isArray(rawUser.roles) ? rawUser.roles.map(String) : ["user"],
  };

  const res = NextResponse.json({
    success: true,
    data: {
      mailbox: {
        id: mailboxUser.id,
        email: mailboxUser.email,
        display_name: mailboxUser.display_name,
      },
    },
  });

  const maxAge = 60 * 60 * 24 * 7;
  res.cookies.set(MF_MAIL_TOKEN_COOKIE, extracted.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge,
    path: "/",
  });
  res.cookies.set(MF_MAIL_USER_COOKIE, JSON.stringify(mailboxUser), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge,
    path: "/",
  });

  return res;
}
