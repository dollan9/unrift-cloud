import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { createCanonicalSkill, listEnrichedSkills } from "@/lib/library/store";
import { parseSkillFrontMatter } from "@/lib/library/metadata";
import type { ArtifactOrigin, DistributionPolicy } from "@/lib/library/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const p = searchParams(request);
    const createdOnly = p.get("tab") === "created";
    const includeSuperseded = p.get("superseded") === "true";
    const skills = await listEnrichedSkills({ createdOnly, includeSuperseded }, principal);
    return wsJson({ skills });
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

    const rawContent = typeof body.content === "string" ? body.content : "";
    const parsed = parseSkillFrontMatter(rawContent);
    const title = (typeof body.title === "string" && body.title.trim()) || parsed.title || "";
    const shortDescription =
      (typeof body.shortDescription === "string" && body.shortDescription.trim()) || parsed.description || undefined;
    const category =
      (typeof body.category === "string" && body.category.trim()) || parsed.category || "General";
    const author =
      (typeof body.author === "string" && body.author.trim()) || parsed.author || undefined;
    const version =
      (typeof body.version === "string" && body.version.trim()) || parsed.version || "1.0.0";

    const origin = (
      typeof body.origin === "string" ? body.origin : "manual"
    ) as ArtifactOrigin;

    const skill = await createCanonicalSkill(
      {
        title,
        content: rawContent,
        shortDescription,
        category,
        author,
        version,
        sourceUrl: typeof body.sourceUrl === "string" ? body.sourceUrl : null,
        origin,
        scope: body.scope === "project" ? "project" : "global",
        projectId: typeof body.projectId === "string" ? body.projectId : null,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        compatibility: Array.isArray(body.compatibility) ? body.compatibility.map(String) : undefined,
        dependencies: Array.isArray(body.dependencies) ? body.dependencies.map(String) : undefined,
        associatedPluginIds: Array.isArray(body.associatedPluginIds) ? body.associatedPluginIds.map(String) : undefined,
        distribution: body.distribution as DistributionPolicy | undefined,
      },
      principal,
    );
    return wsJson({ skill }, 201);
  } catch (error) {
    return wsError(error);
  }
}
