import { getCurrentSession } from "@/lib/auth/current";
import { json, originGuard } from "@/lib/api/respond";

/**
 * Secrets Vault is owner-session ONLY.
 *
 * Middleware lets agent browser sessions reach panel routes and machine
 * bearer tokens reach some /api routes, so every secrets route re-checks
 * here: a valid human owner session cookie (`unrift_session`) is required,
 * and any Authorization bearer header (agent/gateway token) is rejected
 * outright. The vault is intentionally not registered in the agent
 * gateway/MCP operation catalog.
 *
 * Returns a Response to short-circuit with, or null when access is allowed.
 */
export async function requireOwnerSession(
  request: Request,
  opts: { mutation?: boolean } = {},
): Promise<Response | null> {
  if (request.headers.get("authorization")) {
    return json(
      { error: "Secrets Vault is only available to the owner's session", code: "FORBIDDEN" },
      403,
    );
  }
  const session = await getCurrentSession();
  if (!session) {
    return json({ error: "Authentication required", code: "UNAUTHENTICATED" }, 401);
  }
  if (opts.mutation) {
    const blocked = originGuard(request);
    if (blocked) return blocked;
  }
  return null;
}
