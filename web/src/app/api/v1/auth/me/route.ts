import { fail, ok } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return fail("UNAUTHORIZED", "Authentication required.", 401);
  }
  return ok({ user });
}
