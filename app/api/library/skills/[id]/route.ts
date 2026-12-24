import { originGuard, readJson } from "@/lib/api/respond";
import { getEnrichedSkill, updateSkillOverride } from "@/lib/library/store";
import type { ArtifactOrigin, DistributionPolicy } from "@/lib/library/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const principal = await resolvePrincipal();
    const { id } = await context.params;
    const skill = await getEnrichedSkill(id, principal);
    if (!skill) return wsJson({ error: "Skill not found", code: "NOT_FOUND" }, 404);
    return wsJson({ skill });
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
    const principal = await resolvePrincipal();
    const { id } = await context.params;
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const updated = await updateSkillOverride(
      id,
      {
        shortDescription: typeof body.shortDescription === "string" ? body.shortDescription : undefined,
        author: typeof body.author === "string" ? body.author : undefined,
        sourceUrl: body.sourceUrl === null ? null : typeof body.sourceUrl === "string" ? body.sourceUrl : undefined,
        version: typeof body.version === "string" ? body.version : undefined,
        category: typeof body.category === "string" ? body.category : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        origin: typeof body.origin === "string" ? (body.origin as ArtifactOrigin) : undefined,
        compatibility: Array.isArray(body.compatibility) ? body.compatibility.map(String) : undefined,
        dependencies: Array.isArray(body.dependencies) ? body.dependencies.map(String) : undefined,
        associatedPluginIds: Array.isArray(body.associatedPluginIds) ? body.associatedPluginIds.map(String) : undefined,
        distribution: body.distribution as DistributionPolicy | undefined,
      },
      principal,
    );
    if (!updated) return wsJson({ error: "Skill not found", code: "NOT_FOUND" }, 404);
    return wsJson({ skill: updated });
  } catch (error) {
    return wsError(error);
  }
}
