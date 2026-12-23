import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { pgGetEntityCounts, type IncomingSyncChange } from "@/lib/storage/pg-sync-repo";
import { getWorkspaceStore } from "@/lib/workspace";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Unified Bearer-authenticated Desktop-to-Cloud bidirectional entity delta sync endpoint.
 * Operates directly through WorkspaceStore (PostgreSQL 17 transactional store when DATABASE_URL
 * is configured, or durable local store in self-hosted/test mode) so Desktop, Cloud UI, Cloud API,
 * Gateway, and Remote MCP share ONE single source of truth with identical entity IDs.
 */
export async function GET(request: Request) {
  const started = Date.now();
  try {
    const { connection, principal } = await authenticateMachineRequest(request);
    const url = new URL(request.url);
    const sinceRaw = Number(url.searchParams.get("since") || 0);
    const since = Number.isFinite(sinceRaw) ? Math.max(0, sinceRaw) : 0;
    const headOnly = url.searchParams.get("headOnly") === "1";
    const limitRaw = Number(url.searchParams.get("limit") || 200);
    const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 200;

    const connStore = getConnectionsStore();
    const wsStore = getWorkspaceStore();

    const [sync, counts] = await Promise.all([
      wsStore.getSyncState(since, { headOnly, limit }, principal),
      headOnly
        ? Promise.resolve(null)
        : wsStore.mode === "postgres"
          ? pgGetEntityCounts()
          : wsStore.health().then((h) => h.counts),
    ]);

    await connStore.recordActivity(
      connection.id,
      headOnly ? "cloud-sync.head" : "cloud-sync.pull",
      Date.now() - started,
    );

    return NextResponse.json(
      {
        ok: true,
        sync,
        counts,
        storageMode: wsStore.mode,
        serverTime: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Sync pull failed",
        code: err instanceof WorkspaceError ? err.code : "UNAUTHORIZED",
      },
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
    const deviceId =
      typeof body.deviceId === "string" && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 128)
        : connection.id;
    const rawChanges = Array.isArray(body.changes) ? (body.changes as IncomingSyncChange[]) : [];
    const connStore = getConnectionsStore();
    const wsStore = getWorkspaceStore();
    const at = new Date().toISOString();

    const result = await wsStore.pushSyncChanges(deviceId, rawChanges, principal);
    const counts =
      wsStore.mode === "postgres"
        ? await pgGetEntityCounts()
        : (await wsStore.health()).counts;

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
        counts,
        storageMode: wsStore.mode,
        serverTime: at,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Sync push failed",
        code: err instanceof WorkspaceError ? err.code : "UNAUTHORIZED",
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
