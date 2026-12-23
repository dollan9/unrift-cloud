import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const url = new URL(request.url);
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const bindings = await getConnectStore().listProjectBindings(projectId);
    return wsJson({ bindings });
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
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may bind external accounts to projects", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const projectId = String(body.projectId ?? "").trim();
    const accountId = String(body.accountId ?? "").trim();
    if (!projectId || !accountId) {
      throw new WorkspaceError("VALIDATION", "projectId and accountId are required", 400);
    }
    const binding = await getConnectStore().createProjectBinding({
      projectId,
      accountId,
      resourceType: typeof body.resourceType === "string" ? body.resourceType : undefined,
      resourceId: typeof body.resourceId === "string" ? body.resourceId : undefined,
      resourceLabel: typeof body.resourceLabel === "string" ? body.resourceLabel : undefined,
      resourceUrl: typeof body.resourceUrl === "string" ? body.resourceUrl : null,
    });
    return wsJson({ binding }, 201);
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may remove project bindings", 403);
    }
    const url = new URL(request.url);
    const id = url.searchParams.get("id") ?? "";
    if (!id) throw new WorkspaceError("VALIDATION", "id query parameter is required", 400);
    await getConnectStore().deleteProjectBinding(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
