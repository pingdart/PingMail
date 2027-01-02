import { NextResponse } from "next/server";
import { MF_ADMIN_TOKEN_COOKIE, MF_ADMIN_USER_COOKIE } from "@/lib/mailforge-client";

export async function POST() {
  const res = NextResponse.json({ success: true, data: { logged_out: true } });
  res.cookies.delete(MF_ADMIN_TOKEN_COOKIE);
  res.cookies.delete(MF_ADMIN_USER_COOKIE);
  return res;
}
