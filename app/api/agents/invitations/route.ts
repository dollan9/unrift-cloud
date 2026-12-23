import { originGuard, readJson } from "@/lib/api/respond";
import { getAgentInvitationsStore } from "@/lib/agents/invitations";
import { resolveBaseUrl } from "@/lib/connections/auth";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { PermissionProfile } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may create agent connection invitations", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body || typeof body.platformId !== "string") {
      throw new WorkspaceError("VALIDATION", "platformId is required", 400);
    }
    const bundle = await getAgentInvitationsStore().createInvitation({
      platformId: body.platformId,
      permissionProfile:
        typeof body.permissionProfile === "string"
          ? (body.permissionProfile as PermissionProfile)
          : "full_workspace",
      allowedProjectIds:
        body.allowedProjectIds === null
          ? null
          : Array.isArray(body.allowedProjectIds)
            ? body.allowedProjectIds.map(String)
            : null,
      ttlMinutes: typeof body.ttlMinutes === "number" ? body.ttlMinutes : 30,
      baseUrl: resolveBaseUrl(request),
    });
    return wsJson(bundle, 201);
  } catch (error) {
    return wsError(error);
  }
}
