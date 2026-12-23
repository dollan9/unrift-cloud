import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { gatewayExecute } from "@/lib/workspace/gateway";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const started = Date.now();
  let connectionId: string | null = null;
  let opName = "gateway.execute";
  try {
    const { connection, principal } = await authenticateMachineRequest(request);
    connectionId = connection.id;
    const body = (await request.json().catch(() => null)) as { op?: unknown; args?: unknown } | null;
    if (!body || typeof body.op !== "string") {
      throw new WorkspaceError("VALIDATION", "op is required", 400);
    }
    opName = body.op;
    const args = (body.args && typeof body.args === "object" ? body.args : {}) as Record<string, unknown>;
    const result = await gatewayExecute(getWorkspaceStore(), opName, args, principal);
    await getConnectionsStore().recordActivity(connection.id, opName, Date.now() - started, null);
    return NextResponse.json(
      { ok: true, op: opName, result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Execution error";
    const status = err instanceof WorkspaceError ? err.status : 500;
    if (connectionId) {
      await getConnectionsStore().recordActivity(connectionId, opName, Date.now() - started, msg);
    }
    return NextResponse.json(
      { ok: false, error: msg, code: err instanceof WorkspaceError ? err.code : "INTERNAL" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
