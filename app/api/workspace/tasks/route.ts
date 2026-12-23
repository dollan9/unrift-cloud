import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { Priority, TaskStatus } from "@/lib/workspace/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const p = searchParams(request);
    const tasks = await getWorkspaceStore().listTasks(
      {
        projectId: p.get("projectId") || undefined,
        status: (p.get("status") as TaskStatus) || undefined,
        priority: (p.get("priority") as Priority) || undefined,
        search: p.get("search") || undefined,
        dueDate: p.get("dueDate") || undefined,
      },
      principal,
    );
    return wsJson({ tasks });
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
    const task = await getWorkspaceStore().createTask(
      {
        projectId: typeof body.projectId === "string" ? body.projectId : "",
        title: typeof body.title === "string" ? body.title : "",
        description: typeof body.description === "string" ? body.description : undefined,
        status: typeof body.status === "string" ? (body.status as TaskStatus) : undefined,
        priority: typeof body.priority === "string" ? (body.priority as Priority) : undefined,
        labels: Array.isArray(body.labels) ? body.labels.map(String) : undefined,
        dueDate: typeof body.dueDate === "string" ? body.dueDate : null,
        estimateHours: typeof body.estimateHours === "number" ? body.estimateHours : null,
        acceptanceCriteria: Array.isArray(body.acceptanceCriteria)
          ? body.acceptanceCriteria.map(String)
          : undefined,
        milestoneId: typeof body.milestoneId === "string" ? body.milestoneId : null,
        assignedAssistantId: typeof body.assignedAssistantId === "string" ? body.assignedAssistantId : null,
      },
      principal,
    );
    return wsJson({ task }, 201);
  } catch (error) {
    return wsError(error);
  }
}
