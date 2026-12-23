import { readJson } from "@/lib/api/respond";
import { getAgentsStore } from "@/lib/agents/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { PermissionProfile } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may view access requests", 403);
    }
    const url = new URL(request.url);
    const status = url.searchParams.get("status") as "pending" | "approved" | "rejected" | "expired" | null;
    return wsJson({ requests: await getAgentsStore().listAccessRequests(status ?? undefined) });
  } catch (error) {
    return wsError(error);
  }
}

/** Public initiation endpoint allowing an external agent to request enrollment. Grants ZERO access until owner approves. */
export async function POST(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const req = await getAgentsStore().createAccessRequest({
      requestedName: String(body.requestedName ?? body.name ?? ""),
      platformId: String(body.platformId ?? "custom-agent"),
      externalAgentId: typeof body.externalAgentId === "string" ? body.externalAgentId : null,
      role: typeof body.role === "string" ? body.role : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      requestedProfile:
        typeof body.requestedProfile === "string"
          ? (body.requestedProfile as PermissionProfile)
          : "collaborator",
      requestedScopes: Array.isArray(body.requestedScopes) ? body.requestedScopes.map(String) : [],
      requestedProjectIds: Array.isArray(body.requestedProjectIds)
        ? body.requestedProjectIds.map(String)
        : null,
      callbackInfo: typeof body.callbackInfo === "string" ? body.callbackInfo : null,
    });
    return wsJson({ request: req, note: "Pending owner approval in UNRIFT Cloud → Agents." }, 201);
  } catch (error) {
    return wsError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may approve or reject requests", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body || typeof body.requestId !== "string") {
      throw new WorkspaceError("VALIDATION", "requestId is required", 400);
    }
    const store = getAgentsStore();
    if (body.action === "reject") {
      await store.rejectAccessRequest(body.requestId);
      return wsJson({ ok: true, status: "rejected" });
    }
    if (body.action === "approve") {
      const provisioned = await store.approveAccessRequest(body.requestId, {
        permissionProfile:
          typeof body.permissionProfile === "string"
            ? (body.permissionProfile as PermissionProfile)
            : undefined,
        allowedProjectIds:
          body.allowedProjectIds === null
            ? null
            : Array.isArray(body.allowedProjectIds)
              ? body.allowedProjectIds.map(String)
              : undefined,
      });
      return wsJson(provisioned, 201);
    }
    throw new WorkspaceError("VALIDATION", "action must be 'approve' or 'reject'", 400);
  } catch (error) {
    return wsError(error);
  }
}
