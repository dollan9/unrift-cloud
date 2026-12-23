import { originGuard, readJson } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const { id } = await ctx.params;
    const principal = await resolvePrincipal();
    const body = (await readJson<Record<string, unknown>>(request)) ?? {};
    const store = getWorkspaceStore();
    if (body.action === "release") {
      return wsJson({ task: await store.releaseTask(id, principal) });
    }
    if (body.action === "heartbeat") {
      return wsJson({
        task: await store.heartbeatTask(
          id,
          typeof body.leaseToken === "string" ? body.leaseToken : "",
          undefined,
          principal,
        ),
      });
    }
    const assistantId = typeof body.assistantId === "string" ? body.assistantId : principal.id;
    const assistantName = typeof body.assistantName === "string" ? body.assistantName : principal.name;
    const task = await store.claimTask(id, assistantId, assistantName, undefined, principal);
    return wsJson({ task });
  } catch (error) {
    return wsError(error);
  }
}
