import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const url = new URL(request.url);
    const result = await getConnectStore().listCatalog({
      query: url.searchParams.get("q") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      maintenanceClass: url.searchParams.get("maintenanceClass") ?? undefined,
      providerKind: url.searchParams.get("providerKind") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 80) || 80,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
    });
    return wsJson(result);
  } catch (error) {
    return wsError(error);
  }
}
