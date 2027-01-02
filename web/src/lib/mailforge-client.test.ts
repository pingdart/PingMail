import assert from "node:assert/strict";
import test from "node:test";
import {
  extractJwtClaims,
  extractTokenFromLoginResponse,
  getMailforgeApiBaseUrl,
  getMailforgeRootUrl,
  mailforgeFetch,
} from "./mailforge-client.ts";

test("mailforge URL helpers strip trailing slashes and /api/v1 for root", () => {
  const prev = process.env.MAILFORGE_API_URL;
  process.env.MAILFORGE_API_URL = "http://127.0.0.1:8000/api/v1/";
  try {
    assert.equal(getMailforgeApiBaseUrl(), "http://127.0.0.1:8000/api/v1");
    assert.equal(getMailforgeRootUrl(), "http://127.0.0.1:8000");
  } finally {
    if (prev === undefined) delete process.env.MAILFORGE_API_URL;
    else process.env.MAILFORGE_API_URL = prev;
  }
});

test("extractTokenFromLoginResponse & extractJwtClaims parse JWT payload", () => {
  const payloadB64 = Buffer.from(
    JSON.stringify({ sub: "u-1", email: "admin@dev.pingdart.com", tenant_id: "t-1", roles: ["admin"] }),
    "utf8"
  ).toString("base64url");
  const fakeJwt = `hdr.${payloadB64}.sig`;

  const extracted = extractTokenFromLoginResponse({
    success: true,
    data: { access_token: fakeJwt, user: { email: "admin@dev.pingdart.com" } },
  });
  assert.ok(extracted);
  assert.equal(extracted.token, fakeJwt);

  const claims = extractJwtClaims(fakeJwt);
  assert.equal(claims.sub, "u-1");
  assert.equal(claims.tenant_id, "t-1");
});

test("mailforgeFetch sends Bearer + X-Tenant-ID and unwraps data/error cleanly", async () => {
  const origFetch = globalThis.fetch;
  const prevUrl = process.env.MAILFORGE_API_URL;
  process.env.MAILFORGE_API_URL = "http://127.0.0.1:8000/api/v1";

  let capturedUrl = "";
  let capturedHeaders: Record<string, string> = {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    return new Response(JSON.stringify({ success: true, data: { initialized: true } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const okRes = await mailforgeFetch<{ initialized: boolean }>("/system/bootstrap-status", {
      token: "jwt-123",
      tenantId: "tenant-abc",
    });
    assert.equal(capturedUrl, "http://127.0.0.1:8000/api/v1/system/bootstrap-status");
    assert.equal(capturedHeaders["Authorization"], "Bearer jwt-123");
    assert.equal(capturedHeaders["X-Tenant-ID"], "tenant-abc");
    assert.equal(okRes.ok, true);
    assert.equal(okRes.data?.initialized, true);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ success: false, error: { message: "Already initialized" } }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    const errRes = await mailforgeFetch("/system/bootstrap", { method: "POST", body: {} });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.status, 409);
    assert.equal(errRes.errorMessage, "Already initialized");
  } finally {
    globalThis.fetch = origFetch;
    if (prevUrl === undefined) delete process.env.MAILFORGE_API_URL;
    else process.env.MAILFORGE_API_URL = prevUrl;
  }
});
