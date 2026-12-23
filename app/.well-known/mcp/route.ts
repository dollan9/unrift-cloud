import { NextResponse } from "next/server";
import { resolveBaseUrl } from "@/lib/connections/auth";
import { SUPPORTED_MCP_VERSIONS } from "@/lib/mcp/server";
import { GATEWAY_CAPABILITIES } from "@/lib/workspace/gateway";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const baseUrl = resolveBaseUrl(request);
  return NextResponse.json(
    {
      name: "UNRIFT Cloud",
      endpoint: `${baseUrl}/api/mcp`,
      gateway: { search: `${baseUrl}/api/gateway/search`, execute: `${baseUrl}/api/gateway/execute`, openapi: `${baseUrl}/api/gateway/openapi.json` },
      transport: "streamable_http",
      supported_versions: SUPPORTED_MCP_VERSIONS,
      operation_count: GATEWAY_CAPABILITIES.length,
    },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" } },
  );
}
