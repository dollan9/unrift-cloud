import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { WorkspaceError, type DesktopSyncConfig } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const started = Date.now();
  try {
    const { connection } = await authenticateMachineRequest(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const store = getConnectionsStore();
    const device = await store.updateDesktopDeviceHeartbeat(connection.id, {
      status: body.status === "offline" ? "offline" : "online",
      lastSyncSeq: typeof body.lastSyncSeq === "number" ? body.lastSyncSeq : undefined,
      lastSyncAt: typeof body.lastSyncAt === "string" ? body.lastSyncAt : undefined,
      syncConfig:
        body.syncConfig && typeof body.syncConfig === "object"
          ? (body.syncConfig as Partial<DesktopSyncConfig>)
          : undefined,
    });
    if (!device) {
      return NextResponse.json({ error: "Device not registered or revoked" }, { status: 404 });
    }
    await store.recordActivity(connection.id, "device.heartbeat", Date.now() - started);
    return NextResponse.json({ ok: true, device }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Heartbeat failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
