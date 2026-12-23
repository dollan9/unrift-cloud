import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectStore } from "@/lib/connect/store";
import type { ConnectAccessMode } from "@/lib/connect/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const policy = await getConnectStore().getPolicy();
    return wsJson({ policy });
  } catch (error) {
    return wsError(error);
  }
}

export async function PATCH(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may modify integration access policies", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const policy = await getConnectStore().updatePolicy({
      autoShareWithAssistants:
        typeof body.autoShareWithAssistants === "boolean" ? body.autoShareWithAssistants : undefined,
      defaultAccessMode: typeof body.defaultAccessMode === "string" ? (body.defaultAccessMode as ConnectAccessMode) : undefined,
      requireApprovalForDestructive:
        typeof body.requireApprovalForDestructive === "boolean" ? body.requireApprovalForDestructive : undefined,
      maxExecutionsPerMinute:
        typeof body.maxExecutionsPerMinute === "number" ? body.maxExecutionsPerMinute : undefined,
      monthlyExecutionBudget:
        typeof body.monthlyExecutionBudget === "number" ? body.monthlyExecutionBudget : undefined,
    });
    return wsJson({ policy });
  } catch (error) {
    return wsError(error);
  }
}
