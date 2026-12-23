import { originGuard, readJson } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await resolvePrincipal();
    return wsJson({ assistants: await getWorkspaceStore().listAssistants() });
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
    if (!body || typeof body.name !== "string" || typeof body.host !== "string") {
      return wsJson({ error: "name and host are required", code: "VALIDATION" }, 400);
    }
    const assistant = await getWorkspaceStore().upsertAssistant(body as never, principal);
    return wsJson({ assistant }, 201);
  } catch (error) {
    return wsError(error);
  }
}
