import { NextResponse } from "next/server";
import { originGuard, readJson } from "@/lib/api/respond";
import { getAuthConfig } from "@/lib/auth/config";
import { FIRST_PARTY_DESKTOP_CLIENT_ID, getConnectionsStore } from "@/lib/connections/store";
import { resolvePrincipal } from "@/lib/workspace/http";
import type { PermissionProfile } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";
import { assertOwner } from "@/lib/workspace/security";
import { oauthHostMetadata } from "@/lib/connections/plugin-catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    assertOwner(await resolvePrincipal());
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const clientId = String(body.client_id ?? "");
    const redirectUri = String(body.redirect_uri ?? "");
    const codeChallenge = String(body.code_challenge ?? "");
    const state = String(body.state ?? "");
    const deviceId = typeof body.device_id === "string" ? body.device_id.slice(0, 128) : "";
    const deviceName =
      typeof body.device_name === "string" && body.device_name.trim()
        ? body.device_name.trim().slice(0, 120)
        : "UNRIFT Desktop";
    const platform =
      typeof body.platform === "string" && body.platform.trim()
        ? body.platform.trim().slice(0, 40)
        : "linux";
    const appVersion =
      typeof body.app_version === "string" && body.app_version.trim()
        ? body.app_version.trim().slice(0, 40)
        : "1.0.3";

    const isFirstPartyDesktop = clientId === FIRST_PARTY_DESKTOP_CLIENT_ID;
    const profile = (
      typeof body.profile === "string" ? body.profile : "full_workspace"
    ) as PermissionProfile;

    if (!isFirstPartyDesktop && !["full_workspace", "collaborator", "readonly"].includes(profile)) {
      throw new WorkspaceError("VALIDATION", "Choose a supported OAuth access profile", 400);
    }
    const store = getConnectionsStore();
    const client = await store.getOAuthClient(clientId);
    if (
      !client ||
      !store.isAllowedRedirectUri(client, redirectUri) ||
      !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge) ||
      (isFirstPartyDesktop && state.length < 16)
    ) {
      return NextResponse.json(
        { error: "Invalid OAuth client, redirect_uri, or PKCE challenge" },
        { status: 400 },
      );
    }

    const host = isFirstPartyDesktop ? { category: "desktop" as const, hostId: "unrift-desktop" } : oauthHostMetadata(client.clientName);
    const issued = await store.createConnection({
      name: isFirstPartyDesktop ? deviceName : client.clientName,
      ...host,
      method: "oauth",
      profile: isFirstPartyDesktop ? "full_workspace" : profile,
    });

    if (isFirstPartyDesktop && deviceId) {
      const authConfig = getAuthConfig();
      await store.registerDesktopDevice({
        connectionId: issued.connection.id,
        installationId: deviceId,
        accountName: authConfig?.accountName ?? process.env.AUTH_ACCOUNT_NAME?.trim() ?? "Owner",
        accountEmail: authConfig?.accountEmail ?? process.env.AUTH_ACCOUNT_EMAIL?.trim() ?? "owner@unrift.local",
        name: deviceName,
        platform,
        appVersion,
      });
    }

    const code = await store.createOAuthCode({
      clientId,
      connectionId: issued.connection.id,
      redirectUri,
      codeChallenge,
      scopes: issued.connection.scopes,
    });

    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    if (state) target.searchParams.set("state", state);
    return NextResponse.json({ redirectTo: target.toString() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authorization failed" },
      { status: err instanceof WorkspaceError ? err.status : 401 },
    );
  }
}
