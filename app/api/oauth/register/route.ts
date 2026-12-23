import { NextResponse } from "next/server";
import { getConnectionsStore } from "@/lib/connections/store";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as {
      client_name?: unknown;
      redirect_uris?: unknown;
    } | null;
    if (!body || !Array.isArray(body.redirect_uris)) {
      throw new WorkspaceError("VALIDATION", "redirect_uris array is required", 400);
    }
    const client = await getConnectionsStore().registerOAuthClient({
      clientName: typeof body.client_name === "string" ? body.client_name : "External AI Client",
      redirectUris: body.redirect_uris.map(String),
    });
    return NextResponse.json(
      {
        client_id: client.clientId,
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: client.grantTypes,
        token_endpoint_auth_method: "none",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "invalid_client_metadata" },
      { status: err instanceof WorkspaceError ? err.status : 400 },
    );
  }
}
