import { originGuard, readJson } from "@/lib/api/respond";
import { getAgentsStore } from "@/lib/agents/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { AgentMessageKind } from "@/lib/agents/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const principal = await resolvePrincipal(request);
    const { id } = await ctx.params;
    const store = getAgentsStore();
    const agent = await store.getAgent(id);
    if (!agent) throw new WorkspaceError("NOT_FOUND", "Agent not found", 404);
    if (principal.role !== "owner" && principal.id !== agent.assistantId && principal.id !== agent.id) {
      throw new WorkspaceError("FORBIDDEN", "Forbidden", 403);
    }
    return wsJson({ messages: await store.listMessages({ agentId: id, limit: 100 }) });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    const { id } = await ctx.params;
    const store = getAgentsStore();
    const target = await store.getAgent(id);
    if (!target) throw new WorkspaceError("NOT_FOUND", "Target agent not found", 404);
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const fromAgent = principal.role === "owner" ? null : await store.getAgentByAssistantId(principal.id);
    const message = await store.sendMessage({
      fromAgentId: fromAgent?.id ?? null,
      fromName: fromAgent?.name ?? principal.name,
      toAgentId: target.id,
      projectId: typeof body.projectId === "string" ? body.projectId : null,
      taskId: typeof body.taskId === "string" ? body.taskId : null,
      handoffId: typeof body.handoffId === "string" ? body.handoffId : null,
      kind: (typeof body.kind === "string" ? body.kind : "message") as AgentMessageKind,
      subject: typeof body.subject === "string" ? body.subject : "",
      body: String(body.body ?? ""),
    });
    return wsJson({ message }, 201);
  } catch (error) {
    return wsError(error);
  }
}
