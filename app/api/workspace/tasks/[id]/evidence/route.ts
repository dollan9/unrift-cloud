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
    const body = await readJson<Record<string, unknown>>(request);
    if (!body || typeof body.summary !== "string") {
      return wsJson({ error: "summary is required", code: "VALIDATION" }, 400);
    }
    const task = await getWorkspaceStore().addTaskEvidence(
      id,
      {
        summary: body.summary,
        commands: Array.isArray(body.commands) ? body.commands.map(String) : [],
        passed: body.passed !== false,
        artifactIds: Array.isArray(body.artifactIds) ? body.artifactIds.map(String) : [],
      },
      principal,
    );
    return wsJson({ task }, 201);
  } catch (error) {
    return wsError(error);
  }
}
