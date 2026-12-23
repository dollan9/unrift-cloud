import { originGuard, readJson } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const principal = await resolvePrincipal();
    return wsJson({ task: await getWorkspaceStore().getTask(id, principal) });
  } catch (error) {
    return wsError(error);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const { id } = await ctx.params;
    const principal = await resolvePrincipal();
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    if (typeof body.comment === "string") {
      const task = await getWorkspaceStore().addTaskComment(id, body.comment, principal);
      return wsJson({ task });
    }
    const task = await getWorkspaceStore().updateTask(id, body as never, principal);
    return wsJson({ task });
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const { id } = await ctx.params;
    const principal = await resolvePrincipal();
    return wsJson(await getWorkspaceStore().deleteTask(id, principal));
  } catch (error) {
    return wsError(error);
  }
}
