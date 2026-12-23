import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const projectId = searchParams(request).get("projectId") || undefined;
    const store = getWorkspaceStore();
    const [checkpoints, handoffs, milestones] = await Promise.all([
      store.listCheckpoints(projectId, principal),
      store.listHandoffs(projectId, principal),
      store.listMilestones(projectId, principal),
    ]);
    return wsJson({ checkpoints, handoffs, milestones });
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
    if (body.kind === "checkpoint") {
      const checkpoint = await store.createCheckpoint(
        {
          projectId: typeof body.projectId === "string" ? body.projectId : "",
          label: typeof body.label === "string" ? body.label : "Checkpoint",
          summary: typeof body.summary === "string" ? body.summary : "",
          commitSha: typeof body.commitSha === "string" ? body.commitSha : null,
          branch: typeof body.branch === "string" ? body.branch : null,
          verificationPassed: Boolean(body.verificationPassed),
        },
        principal,
      );
      return wsJson({ checkpoint }, 201);
    }
    if (body.kind === "milestone") {
      const milestone = await store.createMilestone(
        {
          projectId: typeof body.projectId === "string" ? body.projectId : "",
          title: typeof body.title === "string" ? body.title : "",
          description: typeof body.description === "string" ? body.description : "",
          dueDate: typeof body.dueDate === "string" ? body.dueDate : null,
        },
        principal,
      );
      return wsJson({ milestone }, 201);
    }
    const arr = (k: string) => (Array.isArray(body[k]) ? (body[k] as unknown[]).map(String) : []);
    const handoff = await store.createHandoff(
      {
        projectId: typeof body.projectId === "string" ? body.projectId : "",
        taskId: typeof body.taskId === "string" ? body.taskId : null,
        sourceAssistant: typeof body.sourceAssistant === "string" ? body.sourceAssistant : principal.name,
        targetAssistant: typeof body.targetAssistant === "string" ? body.targetAssistant : null,
        completedActions: arr("completedActions"),
        currentState: typeof body.currentState === "string" ? body.currentState : "",
        modifiedFiles: arr("modifiedFiles"),
        repoRefs: arr("repoRefs"),
        commitIds: arr("commitIds"),
        uncommittedRefs: arr("uncommittedRefs"),
        commandsExecuted: arr("commandsExecuted"),
        verificationResults: arr("verificationResults"),
        unresolvedIssues: arr("unresolvedIssues"),
        knownRisks: arr("knownRisks"),
        nextSteps: arr("nextSteps"),
        requiredPermissions: arr("requiredPermissions"),
        knowledgeRefs: arr("knowledgeRefs"),
        checkpointId: typeof body.checkpointId === "string" ? body.checkpointId : null,
      },
      principal,
    );
    return wsJson({ handoff }, 201);
  } catch (error) {
    return wsError(error);
  }
}
