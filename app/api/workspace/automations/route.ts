import { originGuard, readJson } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await resolvePrincipal();
    return wsJson({ automations: await getWorkspaceStore().listAutomations() });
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
    if (body.action === "toggle" && typeof body.id === "string") {
      return wsJson({ automation: await store.toggleAutomation(body.id, Boolean(body.enabled), principal) });
    }
    const automation = await store.createAutomation(
      {
        name: typeof body.name === "string" ? body.name : "",
        eventType: typeof body.eventType === "string" ? body.eventType : "",
        actionType: typeof body.actionType === "string" ? (body.actionType as never) : "notify",
        target: typeof body.target === "string" ? body.target : "",
      },
      principal,
    );
    return wsJson({ automation }, 201);
  } catch (error) {
    return wsError(error);
  }
}
