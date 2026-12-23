import { originGuard, readJson } from "@/lib/api/respond";
import { getAgentsStore } from "@/lib/agents/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { IntelligenceKind } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const principal = await resolvePrincipal(request);
    const { id } = await ctx.params;
    const store = getAgentsStore();
    const agent = await store.getAgent(id);
    if (!agent) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    if (principal.role !== "owner" && principal.id !== agent.assistantId && principal.id !== agent.id) {
      throw new WorkspaceError("FORBIDDEN", "Cannot read another agent's private working memory", 403);
    }
    return wsJson({ memories: await store.listPrivateMemories(id) });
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
    const agent = await store.getAgent(id);
    if (!agent) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    if (principal.role !== "owner" && principal.id !== agent.assistantId && principal.id !== agent.id) {
      throw new WorkspaceError("FORBIDDEN", "Cannot modify another agent's private working memory", 403);
    }

    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    if (body.action === "promote" && typeof body.memoryId === "string") {
      const list = await store.listPrivateMemories(id);
      const mem = list.find((m) => m.id === body.memoryId);
      if (!mem) throw new WorkspaceError("NOT_FOUND", "Private memory not found", 404);
      const kindRaw = typeof body.kind === "string" ? body.kind : "memory";
      const kind = (["memory", "lesson", "mistake", "solution", "domain", "software", "decision"].includes(kindRaw)
        ? kindRaw
        : "memory") as IntelligenceKind;
      // Always enters shared intelligence as unverified proposal with explicit provenance!
      const intel = await getWorkspaceStore().createIntelligence(
        {
          kind,
          scope: mem.projectId ? "project" : "global",
          projectId: mem.projectId,
          title: mem.title,
          content: mem.content,
          tags: [...mem.tags, "agent-proposal", agent.platformId],
          provenance: `agent:${agent.id}:${agent.platformId}`,
          verification: "unverified",
        },
        principal,
      );
      await store.markMemoryPromoted(mem.id, intel.id);
      await store.recordActivity({
        agentId: agent.id,
        eventType: "knowledge",
        action: "agent.memory.promoted",
        resourceType: "intelligence",
        resourceId: intel.id,
        projectId: mem.projectId,
        outcome: "ok",
        detail: `Proposed shared ${kind}: ${mem.title} (unverified)`,
      });
      return wsJson({ intelligence: intel }, 201);
    }

    const memory = await store.createPrivateMemory(id, {
      title: String(body.title ?? ""),
      content: String(body.content ?? ""),
      projectId: typeof body.projectId === "string" ? body.projectId : null,
      category: typeof body.category === "string" ? body.category : "working_note",
      tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
    });
    return wsJson({ memory }, 201);
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    const { id } = await ctx.params;
    const url = new URL(request.url);
    const memoryId = url.searchParams.get("memoryId") ?? "";
    if (!memoryId) throw new WorkspaceError("VALIDATION", "memoryId is required", 400);
    const store = getAgentsStore();
    const agent = await store.getAgent(id);
    if (!agent) throw new WorkspaceError("NOT_FOUND", "Agent not found", 404);
    if (principal.role !== "owner" && principal.id !== agent.assistantId && principal.id !== agent.id) {
      throw new WorkspaceError("FORBIDDEN", "Forbidden", 403);
    }
    await store.deletePrivateMemory(id, memoryId);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
