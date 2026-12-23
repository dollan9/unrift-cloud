import { assertOwner } from "@/lib/workspace/security";
import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectionsStore } from "@/lib/connections/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertOwner(await resolvePrincipal());
    const { id } = await ctx.params;
    return wsJson({ connection: await getConnectionsStore().getConnection(id) });
  } catch (error) {
    return wsError(error);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    assertOwner(await resolvePrincipal());
    const { id } = await ctx.params;
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const store = getConnectionsStore();
    if (body.action === "rotate") {
      return wsJson(await store.rotateConnectionToken(id));
    }
    if (body.action === "revoke") {
      return wsJson({ connection: await store.revokeConnection(id) });
    }
    const connection = await store.updateConnection(id, body as never);
    return wsJson({ connection });
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    assertOwner(await resolvePrincipal());
    const { id } = await ctx.params;
    await getConnectionsStore().removeConnection(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
