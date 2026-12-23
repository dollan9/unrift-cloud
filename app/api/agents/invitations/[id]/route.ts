import { originGuard } from "@/lib/api/respond";
import { getAgentInvitationsStore } from "@/lib/agents/invitations";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may inspect invitations", 403);
    }
    const { id } = await ctx.params;
    const result = await getAgentInvitationsStore().getInvitation(id);
    if (!result) {
      throw new WorkspaceError("NOT_FOUND", `Invitation not found: ${id}`, 404);
    }
    return wsJson(result);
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
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may revoke invitations", 403);
    }
    const { id } = await ctx.params;
    await getAgentInvitationsStore().revokeInvitation(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
