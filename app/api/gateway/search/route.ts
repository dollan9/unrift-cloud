import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { gatewaySchema, gatewaySearch } from "@/lib/workspace/gateway";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const started = Date.now();
  try {
    const { connection } = await authenticateMachineRequest(request);
    const url = new URL(request.url);
    const op = url.searchParams.get("op");
    if (op) {
      const schema = gatewaySchema(op);
      if (!schema) throw new WorkspaceError("NOT_FOUND", `Unknown op: ${op}`, 404);
      await getConnectionsStore().recordActivity(connection.id, `gateway.schema:${op}`, Date.now() - started);
      return NextResponse.json({ capability: schema }, { headers: { "Cache-Control": "no-store" } });
    }
    const q = url.searchParams.get("q") || "";
    const category = url.searchParams.get("category") || undefined;
    const capabilities = gatewaySearch(q, category);
    await getConnectionsStore().recordActivity(connection.id, "gateway.search", Date.now() - started);
    return NextResponse.json(
      { protocol: "unrift-gateway/1", total: capabilities.length, capabilities },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error", code: err instanceof WorkspaceError ? err.code : "INTERNAL" },
      { status: err instanceof WorkspaceError ? err.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  return GET(request);
}
