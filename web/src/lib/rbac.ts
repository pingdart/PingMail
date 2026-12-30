import { fail } from "./api-response.ts";
import { getAuthenticatedUser, type AuthenticatedUser } from "./auth.ts";

export async function requireAuth(): Promise<
  { user: AuthenticatedUser; response?: never } | { user?: never; response: Response }
> {
  const user = await getAuthenticatedUser();
  if (!user) {
    return { response: fail("UNAUTHORIZED", "Authentication required.", 401) };
  }
  return { user };
}

export async function requireAdmin(): Promise<
  { user: AuthenticatedUser; response?: never } | { user?: never; response: Response }
> {
  const auth = await requireAuth();
  if (auth.response) return auth;
  if (!auth.user.roles.includes("admin")) {
    return { response: fail("FORBIDDEN", "Administrator role required.", 403) };
  }
  return { user: auth.user };
}
