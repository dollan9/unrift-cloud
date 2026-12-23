import { NextResponse } from "next/server";
import { originGuard, readJson } from "@/lib/api/respond";
import { getConnectionsStore } from "@/lib/connections/store";
import { resolvePrincipal } from "@/lib/workspace/http";
import type { PermissionProfile } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    await resolvePrincipal();
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    const clientId = String(body.client_id ?? "");
    const redirectUri = String(body.redirect_uri ?? "");
    const codeChallenge = String(body.code_challenge ?? "");
    const state = String(body.state ?? "");
    const profile = (typeof body.profile === "string" ? body.profile : "full_workspace") as PermissionProfile;
    const store = getConnectionsStore();
    const client = await store.getOAuthClient(clientId);
    if (!client || !client.redirectUris.includes(redirectUri) || !codeChallenge) {
      return NextResponse.json({ error: "Invalid OAuth client or redirect_uri" }, { status: 400 });
    }
    const issued = await store.createConnection({
      name: client.clientName,
      category: "web",
      hostId: "claude-web",
      method: "oauth",
      profile,
    });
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
      { status: 401 },
    );
  }
}
