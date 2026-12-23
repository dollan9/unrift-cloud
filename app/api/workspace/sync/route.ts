import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const p = searchParams(request);
    const store = getWorkspaceStore();
    const view = p.get("view") || "sync";
    if (view === "audit") return wsJson({ audit: await store.listAudit(Number(p.get("limit") || 100)) });
    if (view === "events") return wsJson({ events: await store.listEvents(Number(p.get("limit") || 50)) });
    if (view === "analytics") return wsJson({ analytics: await store.getAnalytics(principal) });
    if (view === "graph") return wsJson({ graph: await store.getGraph(principal) });
    if (view === "snapshot") return wsJson({ snapshot: await store.exportSnapshot() });
    const since = Number(p.get("since") || 0);
    return wsJson({ sync: await store.getSyncState(Number.isFinite(since) ? since : 0) });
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
    if (body.action === "resolve_conflict" && typeof body.id === "string") {
      const resolution =
        body.resolution === "accept_client" || body.resolution === "merged"
          ? body.resolution
          : "keep_server";
      return wsJson({ conflict: await store.resolveConflict(body.id, resolution) });
    }
    const result = await store.pushSyncChanges(
      typeof body.deviceId === "string" ? body.deviceId : "unknown-device",
      Array.isArray(body.changes) ? (body.changes as never) : [],
      principal,
    );
    return wsJson(result);
  } catch (error) {
    return wsError(error);
  }
}
