import { originGuard, readJson } from "@/lib/api/respond";
import { connectVerifyAccount } from "@/lib/connect/gateway";
import { getConnectStore } from "@/lib/connect/store";
import type { ConnectAccessMode } from "@/lib/connect/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may manage connected accounts", 403);
    }
    const { id } = await ctx.params;
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const store = getConnectStore();
    if (body.action === "verify" || body.action === "test") {
      const verification = await connectVerifyAccount(store, principal, id);
      const account = (await store.listAccounts()).find((a) => a.id === id) ?? null;
      return wsJson({ verification, account });
    }
    if (body.action === "revoke") {
      const account = await store.revokeAccount(id);
      return wsJson({ account });
    }

    const account = await store.updateAccount(id, {
      label: typeof body.label === "string" ? body.label : undefined,
      accountIdentifier: typeof body.accountIdentifier === "string" ? body.accountIdentifier : undefined,
      isDefault: typeof body.isDefault === "boolean" ? body.isDefault : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      accessMode: typeof body.accessMode === "string" ? (body.accessMode as ConnectAccessMode) : undefined,
      allowedAssistantIds:
        body.allowedAssistantIds === null
          ? null
          : Array.isArray(body.allowedAssistantIds)
            ? body.allowedAssistantIds.map(String)
            : undefined,
      allowedProjectIds:
        body.allowedProjectIds === null
          ? null
          : Array.isArray(body.allowedProjectIds)
            ? body.allowedProjectIds.map(String)
            : undefined,
      allowedActions:
        body.allowedActions === null
          ? null
          : Array.isArray(body.allowedActions)
            ? body.allowedActions.map(String)
            : undefined,
      deniedActions: Array.isArray(body.deniedActions) ? body.deniedActions.map(String) : undefined,
    });
    return wsJson({ account });
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may delete connected accounts", 403);
    }
    const { id } = await ctx.params;
    await getConnectStore().deleteAccount(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
