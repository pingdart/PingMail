import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { fail } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { MAILBOX_COOKIE_NAME, revokeMailboxSession } from "@/lib/mailbox-auth";

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(MAILBOX_COOKIE_NAME)?.value;
  if (rawToken) {
    await revokeMailboxSession(rawToken).catch(() => {});
  }
  const res = NextResponse.json({ success: true, data: { logged_out: true } });
  res.cookies.delete(MAILBOX_COOKIE_NAME);
  return res;
}
