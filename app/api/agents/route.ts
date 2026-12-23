import { originGuard, readJson } from "@/lib/api/respond";
import { AGENT_PLATFORMS } from "@/lib/agents/providers";
import { getAgentsStore } from "@/lib/agents/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { PermissionProfile } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal(request);
    const url = new URL(request.url);
    const sortRaw = url.searchParams.get("sort");
    const sort = sortRaw === "name" || sortRaw === "created" ? sortRaw : "activity";
    const store = getAgentsStore();
    const [agents, requests] = await Promise.all([
      store.listAgents({
        query: url.searchParams.get("q") ?? undefined,
        providerId: url.searchParams.get("provider") ?? undefined,
        role: url.searchParams.get("role") ?? undefined,
        connectionState: url.searchParams.get("status") ?? undefined,
        authState: url.searchParams.get("auth") ?? undefined,
        sort,
      }),
      principal.role === "owner" ? store.listAccessRequests("pending") : Promise.resolve([]),
    ]);
    return wsJson({ agents, pendingRequests: requests, platforms: AGENT_PLATFORMS });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may register autonomous agents", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const result = await getAgentsStore().registerAgent({
      name: String(body.name ?? ""),
      platformId: String(body.platformId ?? "custom-agent"),
      role: typeof body.role === "string" ? body.role : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      externalAgentId: typeof body.externalAgentId === "string" ? body.externalAgentId : null,
      modelName: typeof body.modelName === "string" ? body.modelName : null,
      avatarUrl: typeof body.avatarUrl === "string" ? body.avatarUrl : null,
      permissionProfile:
        typeof body.permissionProfile === "string"
          ? (body.permissionProfile as PermissionProfile)
          : "collaborator",
      customScopes: Array.isArray(body.customScopes) ? body.customScopes.map(String) : undefined,
      allowedProjectIds:
        body.allowedProjectIds === null
          ? null
          : Array.isArray(body.allowedProjectIds)
            ? body.allowedProjectIds.map(String)
            : null,
      ttlDays: typeof body.ttlDays === "number" ? body.ttlDays : 90,
    });
    return wsJson(result, 201);
  } catch (error) {
    return wsError(error);
  }
}
