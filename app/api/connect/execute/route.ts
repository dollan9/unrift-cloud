import { readJson } from "@/lib/api/respond";
import { connectExecuteAction } from "@/lib/connect/gateway";
import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const principal = await resolvePrincipal(request);
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const actionId = String(body.actionId ?? "").trim();
    if (!actionId) throw new WorkspaceError("VALIDATION", "actionId is required", 400);

    const result = await connectExecuteAction(getConnectStore(), principal, {
      actionId,
      args: (body.args && typeof body.args === "object" ? body.args : {}) as Record<string, unknown>,
      accountId: typeof body.accountId === "string" ? body.accountId : undefined,
      projectId: typeof body.projectId === "string" ? body.projectId : undefined,
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      confirmDestructive: body.confirmDestructive === true,
    });
    return wsJson(result);
  } catch (error) {
    return wsError(error);
  }
}
