import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AgentProfileClient } from "@/components/agents/AgentProfileClient";
import { getAgentsStore } from "@/lib/agents/store";
import { getConnectionsStore } from "@/lib/connections/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";

export default async function AgentProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const principal = await resolvePrincipal().catch(() => null);
  const aStore = getAgentsStore();
  const agent = await aStore.getAgent(decodeURIComponent(id));
  if (!agent) notFound();
  if (
    principal &&
    principal.role !== "owner" &&
    principal.id !== agent.assistantId &&
    principal.id !== agent.id
  ) {
    notFound();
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
    aStore.listPrivateMemories(agent.id),
    aStore.listExecutionInstances(agent.id),
    aStore.listActivity(agent.id, 80),
    aStore.listMessages({ agentId: agent.id, limit: 80 }),
    aStore.listBrowserSessions(agent.id),
    agent.connectionId ? getConnectionsStore().getConnection(agent.connectionId).catch(() => null) : Promise.resolve(null),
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
  const knowledgeContributions = intel.filter(
    (i) => i.provenance.includes(agent.id) || (agent.assistantId ? i.provenance.includes(agent.assistantId) : false),
  );
  const skills = intel.filter((i) => i.kind === "skill");
  const agentHandoffs = handoffs.filter(
    (h) => matchIds.has(h.sourceAssistant) || (h.targetAssistant && matchIds.has(h.targetAssistant)),
  );

  const hdrs = await headers();
  const proto = hdrs.get("x-forwarded-proto") || "https";
  const host = hdrs.get("x-forwarded-host") || hdrs.get("host") || "unrift-cloud.vercel.app";
  const baseUrl = process.env.UNRIFT_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || `${proto}://${host}`;

  return (
    <AgentProfileClient
      initialAgent={agent}
      initialConnection={
        connection
          ? {
              id: connection.id,
              tokenPrefix: connection.tokenPrefix,
              tokenExpiresAt: connection.tokenExpiresAt,
              requestCount: connection.requestCount,
              errorCount: connection.errorCount,
              lastOp: connection.lastOp,
            }
          : null
      }
      tasks={agentTasks}
      assignedProjects={assignedProjects}
      allProjects={projects.map((p) => ({ id: p.id, name: p.name }))}
      initialMemories={memories}
      sharedIntelligence={intel.slice(0, 30)}
      knowledgeContributions={knowledgeContributions}
      skills={skills.slice(0, 40)}
      handoffs={agentHandoffs}
      executions={executions}
      initialActivity={activity}
      initialMessages={messages}
      initialBrowserSessions={browserSessions}
      locality={{
        cloud: docs.length + intel.length,
        synced: projects.length + tasks.length,
        localOnly: artifacts.filter((a) => a.location === "local").length,
      }}
      baseUrl={baseUrl}
      isOwner={principal?.role === "owner"}
    />
  );
}
