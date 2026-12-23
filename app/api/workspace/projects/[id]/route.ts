import { originGuard, readJson } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const principal = await resolvePrincipal();
    const store = getWorkspaceStore();
    const project = await store.getProject(id, principal);
    const [tasks, milestones, docs, checkpoints, handoffs, artifacts] = await Promise.all([
      store.listTasks({ projectId: project.id }, principal),
      store.listMilestones(project.id, principal),
      store.listDocs({ projectId: project.id }, principal),
      store.listCheckpoints(project.id, principal),
      store.listHandoffs(project.id, principal),
      store.listArtifacts(project.id, principal),
    ]);
    return wsJson({ project, tasks, milestones, docs, checkpoints, handoffs, artifacts });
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
    const project = await getWorkspaceStore().updateProject(id, body as never, principal);
    return wsJson({ project });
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
    const project = await getWorkspaceStore().deleteProject(id, principal);
    return wsJson({ project });
  } catch (error) {
    return wsError(error);
  }
}
