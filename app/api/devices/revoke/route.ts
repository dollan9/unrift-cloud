import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const { connection } = await authenticateMachineRequest(request);
    const store = getConnectionsStore();
    const device = await store.getDesktopDeviceByConnection(connection.id);
    if (device) {
      await store.revokeDesktopDevice(device.id);
    } else {
      await store.revokeConnection(connection.id);
    }
    return NextResponse.json({ ok: true, revoked: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Revoke failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
