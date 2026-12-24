import { originGuard, readJson } from "@/lib/api/respond";
import { AI_HOST_REGISTRY } from "@/lib/library/hosts";
import { listDeployments, syncHostLibrary } from "@/lib/library/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await resolvePrincipal();
    const deployments = await listDeployments();
    return wsJson({ hosts: AI_HOST_REGISTRY, deployments });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    await resolvePrincipal();
    const body = await readJson<{ hostId?: string }>(request);
    if (!body?.hostId) {
      return wsJson({ error: "hostId is required", code: "VALIDATION" }, 400);
    }
    const result = await syncHostLibrary(body.hostId);
    return wsJson(result);
  } catch (error) {
    return wsError(error);
  }
}
