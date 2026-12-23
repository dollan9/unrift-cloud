import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") ?? 50) || 50;
    const store = getConnectStore();
    const [executions, webhooks] = await Promise.all([
      store.listExecutions(limit),
      store.listWebhooks(limit),
    ]);
    return wsJson({ executions, webhooks });
  } catch (error) {
    return wsError(error);
  }
}
