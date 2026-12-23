import { originGuard, readJson } from "@/lib/api/respond";
import { getAgentsStore } from "@/lib/agents/store";
import { getConnectionsStore } from "@/lib/connections/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { PermissionProfile } from "@/lib/workspace/types";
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

    // An agent session may only inspect its own full profile (or peer basic metadata via agent.list).
    if (principal.role !== "owner" && principal.id !== agent.assistantId && principal.id !== agent.id) {
      throw new WorkspaceError("FORBIDDEN", "Agents cannot inspect another agent's private profile", 403);
    }

    if (new URL(request.url).searchParams.get("view") === "connection") {
      const connection = agent.connectionId ? await getConnectionsStore().getConnection(agent.connectionId) : null;
      return wsJson({ agent, connection: { status: connection?.status, lastOp: connection?.lastOp, lastUsedAt: connection?.lastUsedAt, lastError: connection?.lastError } });
    }

    const ws = getWorkspaceStore();
    const [
      tasks,
      projects,
      intel,
      docs,
      handoffs,
      artifacts,
      memories,
      executions,
      activity,
      messages,
      browserSessions,
      connection,
    ] = await Promise.all([
      ws.listTasks(),
      ws.listProjects(),
      ws.listIntelligence(),
      ws.listDocs(),
      ws.listHandoffs(),
      ws.listArtifacts(),
      store.listPrivateMemories(agent.id),
      store.listExecutionInstances(agent.id),
      store.listActivity(agent.id, 80),
      store.listMessages({ agentId: agent.id, limit: 80 }),
      store.listBrowserSessions(agent.id),
      agent.connectionId
        ? getConnectionsStore().getConnection(agent.connectionId).catch(() => null)
        : Promise.resolve(null),
    ]);

    const matchIds = new Set([agent.id, agent.assistantId].filter((x): x is string => Boolean(x)));
    const agentTasks = tasks.filter(
      (t) =>
        (t.assignedAssistantId && matchIds.has(t.assignedAssistantId)) ||
        (t.claim?.assistantId && matchIds.has(t.claim.assistantId)),
    );
    const assignedProjects = projects.filter(
      (p) =>
        agent.allowedProjectIds === null ||
        agent.allowedProjectIds.includes(p.id) ||
        p.assignedAssistantIds.some((aid) => matchIds.has(aid)),
    );
    const agentKnowledge = intel.filter(
      (i) =>
        i.provenance.includes(agent.id) ||
        (agent.assistantId ? i.provenance.includes(agent.assistantId) : false),
    );
    const skills = intel.filter((i) => i.kind === "skill");
    const agentHandoffs = handoffs.filter(
      (h) => matchIds.has(h.sourceAssistant) || (h.targetAssistant && matchIds.has(h.targetAssistant)),
    );

    const locality = {
      cloud: docs.length + intel.length,
      synced: projects.length + tasks.length,
      localOnly: artifacts.filter((a) => a.location === "local").length,
    };

    return wsJson({
      agent,
      connection,
      tasks: agentTasks,
      projects: assignedProjects,
      allProjects: projects.map((p) => ({ id: p.id, name: p.name })),
      privateMemories: memories,
      sharedIntelligence: intel.slice(0, 30),
      knowledgeContributions: agentKnowledge,
      skills: skills.slice(0, 40),
      handoffs: agentHandoffs,
      executions,
      activity,
      messages,
      browserSessions,
      locality,
    });
  } catch (error) {
    return wsError(error);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may modify agent settings", 403);
    }
    const { id } = await ctx.params;
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const store = getAgentsStore();

    if (body.action === "rotate") {
      return wsJson(await store.rotateAgentCredentials(id));
    }
    if (body.action === "revoke") {
      return wsJson({ agent: await store.revokeAgent(id) });
    }
    if (body.action === "revoke_session" && typeof body.sessionId === "string") {
      await store.revokeBrowserSession(body.sessionId);
      return wsJson({ ok: true });
    }
    if (body.action === "suspend") {
      return wsJson({ agent: await store.updateAgent(id, { authState: "suspended" }) });
    }
    if (body.action === "resume") {
      return wsJson({ agent: await store.updateAgent(id, { authState: "authorized" }) });
    }

    const updated = await store.updateAgent(id, {
      name: typeof body.name === "string" ? body.name : undefined,
      role: typeof body.role === "string" ? body.role : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      externalAgentId:
        body.externalAgentId === null
          ? null
          : typeof body.externalAgentId === "string"
            ? body.externalAgentId
            : undefined,
      modelName:
        body.modelName === null
          ? null
          : typeof body.modelName === "string"
            ? body.modelName
            : undefined,
      avatarUrl:
        body.avatarUrl === null
          ? null
          : typeof body.avatarUrl === "string"
            ? body.avatarUrl
            : undefined,
      permissionProfile:
        typeof body.permissionProfile === "string"
          ? (body.permissionProfile as PermissionProfile)
          : undefined,
      customScopes: Array.isArray(body.customScopes) ? body.customScopes.map(String) : undefined,
      allowedProjectIds:
        body.allowedProjectIds === null
          ? null
          : Array.isArray(body.allowedProjectIds)
            ? body.allowedProjectIds.map(String)
            : undefined,
    });
    return wsJson({ agent: updated });
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may remove an agent", 403);
    }
    const { id } = await ctx.params;
    await getAgentsStore().deleteAgent(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
