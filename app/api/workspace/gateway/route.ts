import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { gatewayExecute, gatewaySearch } from "@/lib/workspace/gateway";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await resolvePrincipal();
    const p = searchParams(request);
    const capabilities = gatewaySearch(p.get("q") || "", p.get("category") || undefined);
    return wsJson({ protocol: "unrift-gateway/1", capabilities });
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
    if (!body || typeof body.op !== "string") {
      return wsJson({ error: "op is required", code: "VALIDATION" }, 400);
    }
    const result = await gatewayExecute(
      getWorkspaceStore(),
      body.op,
      (body.args && typeof body.args === "object" ? body.args : {}) as Record<string, unknown>,
      principal,
    );
    return wsJson({ ok: true, op: body.op, result });
  } catch (error) {
    return wsError(error);
  }
}
