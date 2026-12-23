import { FULL_WORKSPACE_SCOPES } from "@/lib/connections/permissions";
import { NextResponse } from "next/server";
import { resolveBaseUrl } from "@/lib/connections/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const baseUrl = resolveBaseUrl(request);
  return NextResponse.json(
    {
      resource: `${baseUrl}/api/mcp`,
      authorization_servers: [baseUrl],
      bearer_methods_supported: ["header"],
      scopes_supported: FULL_WORKSPACE_SCOPES,
    },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" } },
  );
}
