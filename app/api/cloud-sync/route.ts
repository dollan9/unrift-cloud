import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bearer-authenticated Desktop-to-Cloud bidirectional delta sync endpoint. */
export async function GET(request: Request) {
  const started = Date.now();
  try {
    const { connection } = await authenticateMachineRequest(request);
    const url = new URL(request.url);
    const since = Number(url.searchParams.get("since") || 0);
    const wsStore = getWorkspaceStore();
    const connStore = getConnectionsStore();
    const [sync, health] = await Promise.all([
      wsStore.getSyncState(Number.isFinite(since) ? Math.max(0, since) : 0),
      wsStore.health(),
    ]);
    await connStore.recordActivity(connection.id, "cloud-sync.pull", Date.now() - started);
    return NextResponse.json(
      {
        ok: true,
        sync,
        counts: health.counts,
        storageMode: health.mode,
        serverTime: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync pull failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  const started = Date.now();
  try {
    const { connection, principal } = await authenticateMachineRequest(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const deviceId = typeof body.deviceId === "string" && body.deviceId.trim()
      ? body.deviceId.trim().slice(0, 128)
      : connection.id;
    const changes = Array.isArray(body.changes) ? (body.changes as never) : [];
    const wsStore = getWorkspaceStore();
    const connStore = getConnectionsStore();
    const result = await wsStore.pushSyncChanges(deviceId, changes, principal);
    const health = await wsStore.health();
    const at = new Date().toISOString();
    await Promise.all([
      connStore.updateDesktopDeviceHeartbeat(connection.id, {
        status: "online",
        lastSyncSeq: result.currentSeq,
        lastSyncAt: at,
      }),
      connStore.recordActivity(connection.id, "cloud-sync.push", Date.now() - started),
    ]);
    return NextResponse.json(
      {
        ok: true,
        ...result,
        counts: health.counts,
        storageMode: health.mode,
        serverTime: at,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync push failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
