import { NextResponse } from "next/server";
import crypto from "node:crypto";

export interface ApiErrorDetail {
  field?: string;
  reason: string;
}

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

export function fail(
  code: string,
  message: string,
  status = 400,
  details?: ApiErrorDetail[]
) {
  return NextResponse.json(
    {
      success: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        request_id: `req-${crypto.randomUUID().slice(0, 12)}`,
      },
    },
    { status }
  );
}
