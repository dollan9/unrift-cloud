import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const p = searchParams(request);
    const dbId = p.get("dbId");
    const store = getWorkspaceStore();
    if (dbId) {
      return wsJson(
        await store.queryDatabase(
          dbId,
          {
            filterText: p.get("q") || undefined,
            filterProperty: p.get("filterProperty") || undefined,
            filterValue: p.get("filterValue") ?? undefined,
            sortBy: p.get("sortBy") || undefined,
            sortDir: p.get("sortDir") === "desc" ? "desc" : "asc",
          },
          principal,
        ),
      );
    }
    const projectId = p.get("projectId") || undefined;
    return wsJson({ databases: await store.listDatabases(projectId, principal) });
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
    if (body.action === "delete_record" && typeof body.dbId === "string" && typeof body.recordId === "string") {
      return wsJson(await store.deleteDatabaseRecord(body.dbId, body.recordId, principal));
    }
    if (body.action === "add_property" && typeof body.dbId === "string" && typeof body.name === "string") {
      const database = await store.addDatabaseProperty(
        body.dbId,
        {
          name: body.name,
          type: (typeof body.type === "string" ? body.type : "text") as never,
          options: Array.isArray(body.options) ? body.options.map(String) : undefined,
          relationDbId: typeof body.relationDbId === "string" ? body.relationDbId : undefined,
          rollupRelationPropertyId: typeof body.rollupRelationPropertyId === "string" ? body.rollupRelationPropertyId : undefined,
          rollupTargetPropertyId: typeof body.rollupTargetPropertyId === "string" ? body.rollupTargetPropertyId : undefined,
          rollupAggregation: typeof body.rollupAggregation === "string" ? (body.rollupAggregation as never) : undefined,
          formulaExpression: typeof body.formulaExpression === "string" ? body.formulaExpression : undefined,
        },
        principal,
      );
      return wsJson({ database });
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
