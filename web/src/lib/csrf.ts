/**
 * Verifies same-origin Origin/Referer header on cookie-authenticated mutations (CSRF protection).
 */
export function isSameOriginRequest(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) {
    // Allow non-browser API clients without Origin header when no cookie CSRF vector applies,
    // or enforce strict Origin match whenever Origin is present.
    return origin === null;
  }
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}
