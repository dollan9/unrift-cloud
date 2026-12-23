import { NextResponse } from "next/server";
import { authenticateMachineRequest, resolveBaseUrl } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { handleMcpRpc, type JsonRpcRequest } from "@/lib/mcp/server";
import { getWorkspaceStore } from "@/lib/workspace";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET(request: Request) {
  const baseUrl = resolveBaseUrl(request);
  // The endpoint is stateless: stream-capable MCP clients may probe GET.
  // Challenge unauthenticated probes; authorized clients can use POST JSON-RPC.
  if ((request.headers.get("accept") ?? "").includes("text/event-stream")) {
    try {
      await authenticateMachineRequest(request);
      return new NextResponse(null, { status: 405, headers: { ...CORS, Allow: "POST, DELETE, OPTIONS" } });
    } catch (error) {
      const status = error instanceof WorkspaceError ? error.status : 500;
      return NextResponse.json({ error: "MCP authorization required" }, {
        status,
        headers: { ...CORS, ...(status === 401 ? { "WWW-Authenticate": `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"` } : {}) },
      });
    }
  }
  return NextResponse.json(
    {
      name: "unrift-cloud-mcp",
      transport: "streamable-http",
      endpoint: `${baseUrl}/api/mcp`,
      oauthDiscovery: `${baseUrl}/.well-known/oauth-authorization-server`,
      note: "Send JSON-RPC 2.0 POST requests with Authorization: Bearer <token>.",
    },
    { status: 200, headers: CORS },
  );
}

export async function DELETE() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(request: Request) {
  const started = Date.now();
  let connectionId: string | null = null;
  let opName = "mcp.rpc";
  try {
    const { connection, principal } = await authenticateMachineRequest(request);
    connectionId = connection.id;
    const rpc = (await request.json().catch(() => null)) as JsonRpcRequest | null;
    if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } },
        { status: 400, headers: CORS },
      );
    }
    opName = rpc.method === "tools/call" ? `mcp:${String(rpc.params?.name ?? "call")}` : `mcp:${rpc.method}`;
    const result = await handleMcpRpc(rpc, getWorkspaceStore(), connection, principal);
    // MCP tool failures are HTTP 200 JSON-RPC responses, not successful connector verification.
    const response = result.body as { error?: unknown; result?: { isError?: boolean } } | null;
    const failed = Boolean(response?.error || response?.result?.isError);
    const toolArgs = rpc.params?.arguments as Record<string, unknown> | undefined;
    if (rpc.method === "tools/call" && rpc.params?.name === "unrift_execute" && toolArgs?.op === "agent.self") {
      opName = "mcp:unrift_agent_bootstrap";
    }
    await getConnectionsStore().recordActivity(connection.id, opName, Date.now() - started, failed ? "MCP request failed" : null);
    if (result.status === 202 || result.body === null) {
      return new NextResponse(null, { status: 202, headers: CORS });
    }
    return NextResponse.json(result.body, { status: result.status, headers: CORS });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "MCP error";
    const status = err instanceof WorkspaceError ? err.status : 500;
    if (connectionId) {
      await getConnectionsStore().recordActivity(connectionId, opName, Date.now() - started, msg);
    }
    const baseUrl = resolveBaseUrl(request);
    const headers: Record<string, string> = { ...CORS };
    if (status === 401) {
      headers["WWW-Authenticate"] = `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`;
    }
    return NextResponse.json(
      { error: msg, code: err instanceof WorkspaceError ? err.code : "INTERNAL" },
      { status, headers },
    );
  }
}
