import { headers } from "next/headers";
import { AgentsDirectoryClient } from "@/components/agents/AgentsDirectoryClient";
import { getAgentsStore } from "@/lib/agents/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const principal = await resolvePrincipal().catch(() => null);
  const aStore = getAgentsStore();
  const ws = getWorkspaceStore();

  const [agents, requests, projects, tasks] = await Promise.all([
    aStore.listAgents(),
    principal?.role === "owner" ? aStore.listAccessRequests("pending") : Promise.resolve([]),
    ws.listProjects(),
    ws.listTasks(),
  ]);

  const taskCountByAssistant: Record<string, number> = {};
  for (const t of tasks) {
    if (t.status === "done" || t.status === "cancelled" || t.status === "verified") continue;
    const key = t.claim?.assistantId ?? t.assignedAssistantId;
    if (key) taskCountByAssistant[key] = (taskCountByAssistant[key] ?? 0) + 1;
  }

  const hdrs = await headers();
  const proto = hdrs.get("x-forwarded-proto") || "https";
  const host = hdrs.get("x-forwarded-host") || hdrs.get("host") || "unrift-cloud.vercel.app";
  const baseUrl = process.env.UNRIFT_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || `${proto}://${host}`;

  return (
    <AgentsDirectoryClient
      initialAgents={agents}
      initialRequests={requests}
      projects={projects.map((p) => ({ id: p.id, name: p.name }))}
      taskCountByAssistant={taskCountByAssistant}
      baseUrl={baseUrl}
      isOwner={principal?.role === "owner"}
    />
  );
}
