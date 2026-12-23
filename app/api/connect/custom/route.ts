import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectStore } from "@/lib/connect/store";
import type { ConnectAuthMethod, ConnectCategory, ConnectCustomConnector } from "@/lib/connect/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const connectors = await getConnectStore().listCustomConnectors();
    return wsJson({ connectors });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may create custom connectors", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const connector = await getConnectStore().createCustomConnector({
      name: String(body.name ?? ""),
      slug: typeof body.slug === "string" ? body.slug : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      kind: (String(body.kind ?? "rest") as ConnectCustomConnector["kind"]),
      category: typeof body.category === "string" ? (body.category as ConnectCategory) : "custom",
      endpointUrl: String(body.endpointUrl ?? ""),
      authMethod: typeof body.authMethod === "string" ? (body.authMethod as ConnectAuthMethod) : "bearer",
      version: typeof body.version === "string" ? body.version : "1.0.0",
      actions: Array.isArray(body.actions) ? (body.actions as ConnectCustomConnector["actions"]) : undefined,
      openapiSpec:
        body.openapiSpec && typeof body.openapiSpec === "object"
          ? (body.openapiSpec as Record<string, unknown>)
          : undefined,
      bearerToken: typeof body.bearerToken === "string" ? body.bearerToken : undefined,
    });
    return wsJson({ connector }, 201);
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may delete custom connectors", 403);
    }
    const url = new URL(request.url);
    const id = url.searchParams.get("id") ?? "";
    if (!id) throw new WorkspaceError("VALIDATION", "id query parameter is required", 400);
    await getConnectStore().deleteCustomConnector(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
