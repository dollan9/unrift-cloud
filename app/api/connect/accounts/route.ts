import { originGuard, readJson } from "@/lib/api/respond";
import { connectVerifyAccount } from "@/lib/connect/gateway";
import { composioCreateConnectLink } from "@/lib/connect/providers/composio";
import { nangoCreateConnectSession } from "@/lib/connect/providers/nango";
import { getConnectStore } from "@/lib/connect/store";
import type {
  ConnectAccessMode,
  ConnectAccountSecretPayload,
  ConnectAuthMethod,
  ConnectProviderKind,
} from "@/lib/connect/types";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await resolvePrincipal(request);
    const url = new URL(request.url);
    const appSlug = url.searchParams.get("appSlug") ?? undefined;
    const accounts = await getConnectStore().listAccounts(appSlug);
    return wsJson({ accounts });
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
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may connect external accounts", 403);
    }
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);

    const store = getConnectStore();
    const appSlug = String(body.appSlug ?? "").trim().toLowerCase();
    if (!appSlug) throw new WorkspaceError("VALIDATION", "appSlug is required", 400);

    const app = await store.getCatalogApp(appSlug);
    const providerKind = (String(body.providerKind ?? app?.providerKind ?? "native") as ConnectProviderKind);
    const label = String(body.label ?? `${app?.name ?? appSlug} Account`).trim();
    const authMethod = (String(body.authMethod ?? "bearer") as ConnectAuthMethod);

    // Managed OAuth redirect flow via Composio or Nango
    if (authMethod === "composio_managed" || (providerKind === "composio" && body.startOAuth === true)) {
      const cfg = await store.getProviderSecret("composio");
      if (!cfg) {
        throw new WorkspaceError("VALIDATION", "Configure your Composio API key in Provider Backends first.", 400);
      }
      const origin = new URL(request.url).origin;
      const state = await store.createOAuthState({
        appSlug,
        providerKind: "composio",
        label,
        redirectUri: `${origin}/integrations`,
      });
      const link = await composioCreateConnectLink(cfg, {
        appSlug,
        userId: "ws_default",
        callbackUrl: `${origin}/integrations?connected=${encodeURIComponent(appSlug)}&state=${encodeURIComponent(state)}`,
      });
      const account = await store.createOrConnectAccount({
        appSlug,
        appName: app?.name ?? appSlug,
        providerKind: "composio",
        label,
        authMethod: "composio_managed",
        externalConnectionId: link.connectedAccountId,
        status: "connecting",
      });
      return wsJson({ account, redirectUrl: link.redirectUrl }, 201);
    }

    if (authMethod === "nango_managed" || (providerKind === "nango" && body.startOAuth === true)) {
      const cfg = await store.getProviderSecret("nango");
      if (!cfg) {
        throw new WorkspaceError("VALIDATION", "Configure your Nango secret key in Provider Backends first.", 400);
      }
      const sess = await nangoCreateConnectSession({ secretKey: cfg.apiKey, host: cfg.baseUrl }, { endUserId: "ws_default", appSlug });
      const account = await store.createOrConnectAccount({
        appSlug,
        appName: app?.name ?? appSlug,
        providerKind: "nango",
        label,
        authMethod: "nango_managed",
        status: "connecting",
      });
      return wsJson({ account, redirectUrl: sess.connectLink }, 201);
    }

    // Direct API key / PAT / Bearer / Remote MCP / Service Account connection
    const secrets: ConnectAccountSecretPayload = {};
    if (typeof body.apiKey === "string" && body.apiKey.trim()) secrets.apiKey = body.apiKey.trim();
    if (typeof body.accessToken === "string" && body.accessToken.trim()) secrets.accessToken = body.accessToken.trim();
    if (typeof body.refreshToken === "string" && body.refreshToken.trim()) secrets.refreshToken = body.refreshToken.trim();
    if (typeof body.endpointUrl === "string" && body.endpointUrl.trim()) secrets.endpointUrl = body.endpointUrl.trim();
    if (typeof body.headerName === "string" && body.headerName.trim()) secrets.headerName = body.headerName.trim();
    if (typeof body.headerPrefix === "string") secrets.headerPrefix = body.headerPrefix;
    if (typeof body.tokenUrl === "string" && body.tokenUrl.trim()) secrets.tokenUrl = body.tokenUrl.trim();
    if (typeof body.webhookSecret === "string" && body.webhookSecret.trim()) secrets.webhookSecret = body.webhookSecret.trim();

    const account = await store.createOrConnectAccount({
      appSlug,
      appName: app?.name ?? appSlug,
      providerKind,
      label,
      accountIdentifier: typeof body.accountIdentifier === "string" ? body.accountIdentifier : "",
      authMethod,
      secrets,
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : [],
      accessMode: typeof body.accessMode === "string" ? (body.accessMode as ConnectAccessMode) : undefined,
      allowedAssistantIds: Array.isArray(body.allowedAssistantIds) ? body.allowedAssistantIds.map(String) : null,
      allowedProjectIds: Array.isArray(body.allowedProjectIds) ? body.allowedProjectIds.map(String) : null,
      isDefault: typeof body.isDefault === "boolean" ? body.isDefault : undefined,
      status: body.verify === true ? "connecting" : "authorization_required",
    });

    let verification = null;
    if (body.verify === true) {
      verification = await connectVerifyAccount(store, principal, account.id);
    }
    const refreshed = (await store.listAccounts(appSlug)).find((a) => a.id === account.id) ?? account;
    return wsJson({ account: refreshed, verification }, 201);
  } catch (error) {
    return wsError(error);
  }
}
