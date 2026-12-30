import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { fail } from "@/lib/api-response";
import { revokeSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/csrf";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin logout request rejected.", 403);
  }

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    await revokeSession(rawToken).catch(() => {});
  }

  const res = NextResponse.json({ success: true, data: { logged_out: true } });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
