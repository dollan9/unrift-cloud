import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const includeArchived = searchParams(request).get("archived") === "true";
    const projects = await getWorkspaceStore().listProjects(principal, includeArchived);
    return wsJson({ projects });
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
    const project = await getWorkspaceStore().createProject(
      {
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : undefined,
        objective: typeof body.objective === "string" ? body.objective : undefined,
        requirements: Array.isArray(body.requirements) ? body.requirements.map(String) : undefined,
        specifications: typeof body.specifications === "string" ? body.specifications : undefined,
        priority: typeof body.priority === "string" ? (body.priority as never) : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        rules: Array.isArray(body.rules) ? body.rules.map(String) : undefined,
        preferences: Array.isArray(body.preferences) ? body.preferences.map(String) : undefined,
        repoRefs: Array.isArray(body.repoRefs) ? (body.repoRefs as never) : undefined,
      },
      principal,
    );
    return wsJson({ project }, 201);
  } catch (error) {
    return wsError(error);
  }
}
