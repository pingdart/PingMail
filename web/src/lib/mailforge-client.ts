export const MF_ADMIN_TOKEN_COOKIE = "pingdart_mf_admin_token";
export const MF_ADMIN_USER_COOKIE = "pingdart_mf_admin_user";
export const MF_MAIL_TOKEN_COOKIE = "pingdart_mf_mail_token";
export const MF_MAIL_USER_COOKIE = "pingdart_mf_mail_user";

export interface MailforgeUser {
  id: string;
  email: string;
  display_name: string;
  tenant_id?: string;
  roles: string[];
}

export function getMailforgeApiBaseUrl(): string {
  const raw =
    process.env.MAILFORGE_API_URL ||
    process.env.NEXT_PUBLIC_MAILFORGE_API_URL ||
    "http://localhost:8000/api/v1";
  return raw.replace(/\/+$/, "");
}

export function getMailforgeRootUrl(): string {
  const base = getMailforgeApiBaseUrl();
  return base.replace(/\/api\/v1$/i, "");
}

export function extractJwtClaims(token: string): Record<string, unknown> {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return {};
    const payload = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function extractTokenFromLoginResponse(
  payload: unknown
): { token: string; user: Record<string, unknown> } | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const data = (obj.data && typeof obj.data === "object" ? obj.data : obj) as Record<
    string,
    unknown
  >;
  const token =
    (typeof data.access_token === "string" && data.access_token) ||
    (typeof data.accessToken === "string" && data.accessToken) ||
    (typeof data.token === "string" && data.token) ||
    (typeof data.jwt === "string" && data.jwt) ||
    "";
  if (!token) return null;
  const user =
    (data.user && typeof data.user === "object"
      ? (data.user as Record<string, unknown>)
      : {}) ?? {};
  return { token, user };
}

export interface MailforgeResponse<T = unknown> {
  ok: boolean;
  status: number;
  data: T | null;
  raw: unknown;
  errorMessage: string | null;
}

export async function mailforgeFetch<T = unknown>(
  endpoint: string,
  options: {
    method?: string;
    token?: string | null;
    tenantId?: string | null;
    body?: unknown;
    headers?: Record<string, string>;
    isRoot?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<MailforgeResponse<T>> {
  const base = options.isRoot ? getMailforgeRootUrl() : getMailforgeApiBaseUrl();
  const path = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = `${base}${path}`;

  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(options.headers ?? {}),
  };
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }
  if (options.tenantId) {
    headers["X-Tenant-ID"] = options.tenantId;
  }

  try {
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body !== undefined
          ? typeof options.body === "string"
            ? options.body
            : JSON.stringify(options.body)
          : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
      cache: "no-store",
    });

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }

    const obj = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    const unwrapped =
      obj && "data" in obj && obj.data !== undefined ? (obj.data as T) : (parsed as T);

    let errorMessage: string | null = null;
    if (!res.ok) {
      const errObj =
        obj?.error && typeof obj.error === "object"
          ? (obj.error as Record<string, unknown>)
          : null;
      errorMessage =
        (typeof errObj?.message === "string" && errObj.message) ||
        (typeof obj?.message === "string" && obj.message) ||
        (typeof obj?.detail === "string" && obj.detail) ||
        (typeof parsed === "string" && parsed) ||
        `MailForge API error (${res.status})`;
    }

    return {
      ok: res.ok,
      status: res.status,
      data: res.ok ? unwrapped : null,
      raw: parsed,
      errorMessage,
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      data: null,
      raw: null,
      errorMessage: err instanceof Error ? err.message : "MailForge API unreachable",
    };
  }
}

export async function getMailforgeAdminSession(): Promise<{
  token: string;
  user: MailforgeUser;
} | null> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  const token = store.get(MF_ADMIN_TOKEN_COOKIE)?.value;
  if (!token) return null;

  let user: MailforgeUser | null = null;
  const rawUser = store.get(MF_ADMIN_USER_COOKIE)?.value;
  if (rawUser) {
    try {
      user = JSON.parse(rawUser) as MailforgeUser;
    } catch {
      user = null;
    }
  }
  if (!user) {
    const claims = extractJwtClaims(token);
    user = {
      id: String(claims.sub ?? claims.user_id ?? "admin"),
      email: String(claims.email ?? ""),
      display_name: String(claims.name ?? claims.display_name ?? claims.email ?? "Administrator"),
      tenant_id: typeof claims.tenant_id === "string" ? claims.tenant_id : undefined,
      roles: Array.isArray(claims.roles)
        ? claims.roles.map(String)
        : [String(claims.role ?? "admin")],
    };
  }
  return { token, user };
}

export async function getMailforgeMailSession(): Promise<{
  token: string;
  user: MailforgeUser;
} | null> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  const token = store.get(MF_MAIL_TOKEN_COOKIE)?.value ?? store.get(MF_ADMIN_TOKEN_COOKIE)?.value;
  if (!token) return null;

  let user: MailforgeUser | null = null;
  const rawUser =
    store.get(MF_MAIL_USER_COOKIE)?.value ?? store.get(MF_ADMIN_USER_COOKIE)?.value;
  if (rawUser) {
    try {
      user = JSON.parse(rawUser) as MailforgeUser;
    } catch {
      user = null;
    }
  }
  if (!user) {
    const claims = extractJwtClaims(token);
    user = {
      id: String(claims.sub ?? claims.user_id ?? "mailbox"),
      email: String(claims.email ?? ""),
      display_name: String(claims.name ?? claims.display_name ?? claims.email ?? "User"),
      tenant_id: typeof claims.tenant_id === "string" ? claims.tenant_id : undefined,
      roles: Array.isArray(claims.roles)
        ? claims.roles.map(String)
        : [String(claims.role ?? "user")],
    };
  }
  return { token, user };
}
