import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { revokeSession, SESSION_COOKIE_NAME } from "@/lib/auth";

export async function POST() {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    await revokeSession(rawToken).catch(() => {});
  }

  const res = NextResponse.json({ success: true, data: { logged_out: true } });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
