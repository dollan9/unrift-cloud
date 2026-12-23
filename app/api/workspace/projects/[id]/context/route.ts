import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const principal = await resolvePrincipal();
    const context = await getWorkspaceStore().buildProjectContext(id, principal);
    return wsJson({ context });
  } catch (error) {
    return wsError(error);
  }
}
