import { originGuard, readJson } from "@/lib/api/respond";
import { deletePlugin, getPlugin, updatePlugin } from "@/lib/library/store";
import type { DistributionPolicy, PluginLifecycleState } from "@/lib/library/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await resolvePrincipal();
    const { id } = await context.params;
    const plugin = await getPlugin(id);
    if (!plugin) return wsJson({ error: "Plugin not found", code: "NOT_FOUND" }, 404);
    return wsJson({ plugin });
  } catch (error) {
    return wsError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    await resolvePrincipal();
    const { id } = await context.params;
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const plugin = await updatePlugin(id, {
      name: typeof body.name === "string" ? body.name : undefined,
      shortDescription: typeof body.shortDescription === "string" ? body.shortDescription : undefined,
      documentation: typeof body.documentation === "string" ? body.documentation : undefined,
      version: typeof body.version === "string" ? body.version : undefined,
      publisher: typeof body.publisher === "string" ? body.publisher : undefined,
      sourceUrl: body.sourceUrl === null ? null : typeof body.sourceUrl === "string" ? body.sourceUrl : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      lifecycleState: typeof body.lifecycleState === "string" ? (body.lifecycleState as PluginLifecycleState) : undefined,
      associatedSkillIds: Array.isArray(body.associatedSkillIds) ? body.associatedSkillIds.map(String) : undefined,
      supportedHosts: Array.isArray(body.supportedHosts) ? body.supportedHosts.map(String) : undefined,
      distribution: body.distribution as DistributionPolicy | undefined,
    });
    if (!plugin) return wsJson({ error: "Plugin not found", code: "NOT_FOUND" }, 404);
    return wsJson({ plugin });
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    await resolvePrincipal();
    const { id } = await context.params;
    const deleted = await deletePlugin(id);
    if (!deleted) return wsJson({ error: "Plugin not found", code: "NOT_FOUND" }, 404);
    return wsJson({ deleted: true });
  } catch (error) {
    return wsError(error);
  }
}
