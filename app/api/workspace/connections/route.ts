import { assertOwner } from "@/lib/workspace/security";
import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectionsStore } from "@/lib/connections/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { ConnectionCategory, ConnectionMethod, PermissionProfile } from "@/lib/workspace/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    assertOwner(await resolvePrincipal());
    const connections = await getConnectionsStore().listConnections();
    return wsJson({ connections });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    assertOwner(await resolvePrincipal());
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const issued = await getConnectionsStore().createConnection({
      name: typeof body.name === "string" ? body.name : "",
      category: (typeof body.category === "string" ? body.category : "desktop") as ConnectionCategory,
      hostId: typeof body.hostId === "string" ? body.hostId : "custom",
      method: (typeof body.method === "string" ? body.method : "remote-mcp") as ConnectionMethod,
      profile: (typeof body.profile === "string" ? body.profile : "full_workspace") as PermissionProfile,
      customScopes: Array.isArray(body.customScopes) ? body.customScopes.map(String) : undefined,
      allowedProjectIds:
        body.allowedProjectIds === null
          ? null
          : Array.isArray(body.allowedProjectIds)
            ? body.allowedProjectIds.map(String)
            : null,
      ttlDays: typeof body.ttlDays === "number" ? body.ttlDays : 90,
    });
    return wsJson(issued, 201);
  } catch (error) {
    return wsError(error);
  }
}
