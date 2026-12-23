import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const url = new URL(request.url);
    const sortRaw = url.searchParams.get("sort");
    const sort = sortRaw === "actions" || sortRaw === "name" ? sortRaw : "recommended";
    const result = await getConnectStore().listCatalog({
      query: url.searchParams.get("q") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      maintenanceClass: url.searchParams.get("maintenanceClass") ?? undefined,
      providerKind: url.searchParams.get("providerKind") ?? undefined,
      authMethod: url.searchParams.get("authMethod") ?? undefined,
      connectedOnly: url.searchParams.get("connectedOnly") === "true",
      sort,
      limit: Number(url.searchParams.get("limit") ?? 48) || 48,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
    });
    return wsJson(result);
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may refresh the catalog", 403);
    }
    const body = (await readJson<{ sources?: Array<"remote_mcp" | "apis_guru" | "nango_oss"> }>(request)) ?? {};
    const store = getConnectStore();
    const publicRes = await store.syncPublicRegistries(
      Array.isArray(body.sources) ? { sources: body.sources } : undefined,
    );

    const extraSynced: string[] = [];
    for (const kind of ["composio", "nango"] as const) {
      const secret = await store.getProviderSecret(kind);
      if (secret) {
        try {
          await store.syncProviderCatalog(kind);
          extraSynced.push(kind);
        } catch {
          // Recorded on provider row
        }
      }
    }

    const catalog = await store.listCatalog({ limit: 48, offset: 0 });
    const providers = await store.listProviders();
    return wsJson({
      refreshed: true,
      providersSynced: [...publicRes.providersSynced, ...extraSynced],
      errors: publicRes.errors,
      counts: catalog.counts,
      providers,
    });
  } catch (error) {
    return wsError(error);
  }
}
