import { searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const p = searchParams(request);
    const q = p.get("q") || "";
    const types = p.get("types")?.split(",").filter(Boolean);
    const projectId = p.get("projectId") || undefined;
    const results = await getWorkspaceStore().search(q, { types, projectId, limit: 30 }, principal);
    return wsJson({ results });
  } catch (error) {
    return wsError(error);
  }
}
