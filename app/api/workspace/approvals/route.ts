import { originGuard, readJson } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await resolvePrincipal();
    return wsJson({ approvals: await getWorkspaceStore().listApprovals() });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal();
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const store = getWorkspaceStore();
    if (body.action === "decide" && typeof body.id === "string") {
      const decision = body.decision === "approved" ? "approved" : "rejected";
      const approval = await store.decideApproval(
        body.id,
        decision,
        typeof body.note === "string" ? body.note : null,
        principal,
      );
      return wsJson({ approval });
    }
    const approval = await store.createApproval(
      {
        projectId: typeof body.projectId === "string" ? body.projectId : null,
        title: typeof body.title === "string" ? body.title : "",
        rationale: typeof body.rationale === "string" ? body.rationale : "",
        action: typeof body.action === "string" ? body.action : "",
        riskLevel: typeof body.riskLevel === "string" ? (body.riskLevel as never) : "medium",
      },
      principal,
    );
    return wsJson({ approval }, 201);
  } catch (error) {
    return wsError(error);
  }
}
