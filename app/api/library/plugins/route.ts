import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { createPlugin, listPlugins } from "@/lib/library/store";
import type {
  ArtifactOrigin,
  DistributionPolicy,
  PluginRuntimeMode,
  PluginType,
} from "@/lib/library/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await resolvePrincipal();
    const p = searchParams(request);
    const createdOnly = p.get("tab") === "created";
    const plugins = await listPlugins({ createdOnly });
    return wsJson({ plugins });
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

    const plugin = await createPlugin({
      name: typeof body.name === "string" ? body.name : "",
      shortDescription: typeof body.shortDescription === "string" ? body.shortDescription : undefined,
      documentation: typeof body.documentation === "string" ? body.documentation : undefined,
      version: typeof body.version === "string" ? body.version : "1.0.0",
      origin: (typeof body.origin === "string" ? body.origin : "manual") as ArtifactOrigin,
      publisher: typeof body.publisher === "string" ? body.publisher : undefined,
      sourceUrl: typeof body.sourceUrl === "string" ? body.sourceUrl : null,
      creatorIdentity: typeof body.creatorIdentity === "string" ? body.creatorIdentity : principal.name,
      packageRef: typeof body.packageRef === "string" ? body.packageRef : null,
      pluginType: (typeof body.pluginType === "string" ? body.pluginType : "mcp") as PluginType,
      runtimeMode: (typeof body.runtimeMode === "string" ? body.runtimeMode : "local") as PluginRuntimeMode,
      supportedHosts: Array.isArray(body.supportedHosts) ? body.supportedHosts.map(String) : undefined,
      supportedOs: Array.isArray(body.supportedOs) ? body.supportedOs.map(String) : undefined,
      requiredPermissions: Array.isArray(body.requiredPermissions) ? body.requiredPermissions.map(String) : undefined,
      dependencies: Array.isArray(body.dependencies) ? body.dependencies.map(String) : undefined,
      associatedSkillIds: Array.isArray(body.associatedSkillIds) ? body.associatedSkillIds.map(String) : undefined,
      capabilities: Array.isArray(body.capabilities) ? body.capabilities.map(String) : undefined,
      distribution: body.distribution as DistributionPolicy | undefined,
    });
    return wsJson({ plugin }, 201);
  } catch (error) {
    return wsError(error);
  }
}
