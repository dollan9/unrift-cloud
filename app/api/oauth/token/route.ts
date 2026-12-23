import { NextResponse } from "next/server";
import { getConnectionsStore } from "@/lib/connections/store";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readParams(request: Request): Promise<Record<string, string>> {
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    const j = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, String(v ?? "")]));
  }
  const text = await request.text();
  return Object.fromEntries(new URLSearchParams(text).entries());
}

export async function POST(request: Request) {
  try {
    const params = await readParams(request);
    const store = getConnectionsStore();
    const grantType = params.grant_type;

    if (grantType === "authorization_code") {
      if (!params.code || !params.client_id || !params.redirect_uri || !params.code_verifier) {
        throw new WorkspaceError("VALIDATION", "Missing OAuth PKCE parameters", 400);
      }
      const issued = await store.exchangeOAuthCode({
        code: params.code,
        clientId: params.client_id,
        redirectUri: params.redirect_uri,
        codeVerifier: params.code_verifier,
      });
      return NextResponse.json(
        {
          access_token: issued.accessToken,
          refresh_token: issued.refreshToken,
          token_type: "Bearer",
          expires_in: Math.max(60, Math.floor((Date.parse(issued.expiresAt) - Date.now()) / 1000)),
          scope: issued.connection.scopes.join(" "),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (grantType === "refresh_token") {
      if (!params.refresh_token) throw new WorkspaceError("VALIDATION", "refresh_token is required", 400);
      const issued = await store.refreshWithToken(params.refresh_token);
      return NextResponse.json(
        {
          access_token: issued.accessToken,
          refresh_token: issued.refreshToken,
          token_type: "Bearer",
          expires_in: Math.max(60, Math.floor((Date.parse(issued.expiresAt) - Date.now()) / 1000)),
          scope: issued.connection.scopes.join(" "),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json({ error: "unsupported_grant_type" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "invalid_grant" },
      { status: err instanceof WorkspaceError ? err.status : 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
