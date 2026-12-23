import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const projectId = searchParams(request).get("projectId") || undefined;
    return wsJson({ databases: await getWorkspaceStore().listDatabases(projectId, principal) });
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
    if (body.action === "add_record" && typeof body.dbId === "string") {
      const record = await store.addDatabaseRecord(
        body.dbId,
        (body.values && typeof body.values === "object" ? body.values : {}) as never,
        principal,
      );
      return wsJson({ record }, 201);
    }
    if (body.action === "update_record" && typeof body.dbId === "string" && typeof body.recordId === "string") {
      const record = await store.updateDatabaseRecord(
        body.dbId,
        body.recordId,
        (body.values && typeof body.values === "object" ? body.values : {}) as never,
        principal,
      );
      return wsJson({ record });
    }
    const database = await store.createDatabase(
      {
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : undefined,
        projectId: typeof body.projectId === "string" ? body.projectId : null,
      },
      principal,
    );
    return wsJson({ database }, 201);
  } catch (error) {
    return wsError(error);
  }
}
