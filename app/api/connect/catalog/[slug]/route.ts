import { getConnectStore } from "@/lib/connect/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    await resolvePrincipal(request);
    const { slug } = await context.params;
    const clean = decodeURIComponent(slug).trim().toLowerCase();
    if (!clean) {
      throw new WorkspaceError("VALIDATION", "Integration slug is required", 400);
    }
    const store = getConnectStore();
    const app = await store.getCatalogAppDetail(clean);
    if (!app) {
      throw new WorkspaceError("NOT_FOUND", `Integration '${clean}' not found`, 404);
    }
    const accounts = await store.listAccounts(app.slug);
    return wsJson({ app, accounts });
  } catch (error) {
    return wsError(error);
  }
}
