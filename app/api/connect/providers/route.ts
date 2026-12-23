import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const providers = await getConnectStore().listProviders();
    return wsJson({ providers });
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
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may configure upstream providers", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const kind = String(body.kind ?? "");
    if (kind !== "composio" && kind !== "nango") {
      throw new WorkspaceError("VALIDATION", "Provider kind must be 'composio' or 'nango'", 400);
    }
    const store = getConnectStore();
    if (body.action === "sync") {
      const synced = await store.syncProviderCatalog(kind);
      const providers = await store.listProviders();
      return wsJson({ synced, providers });
    }

    const provider = await store.configureProvider({
      kind,
      apiKey: String(body.apiKey ?? ""),
      baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
      syncCatalog: body.syncCatalog !== false,
    });
    return wsJson({ provider }, 201);
  } catch (error) {
    return wsError(error);
  }
}
