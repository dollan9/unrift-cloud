import { NextResponse } from "next/server";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { isPostgresConfigured } from "@/lib/storage/pg";
import {
  pgGetEntityCounts,
  pgPullSyncChanges,
  pgPushSyncChanges,
  type IncomingSyncChange,
} from "@/lib/storage/pg-sync-repo";
import { getWorkspaceStore } from "@/lib/workspace";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Bearer-authenticated Desktop-to-Cloud bidirectional entity delta sync endpoint.
 * - Uses durable transactional PostgreSQL (`workspace_entities`, `sync_changes`, `sync_conflicts`)
 *   when `DATABASE_URL` / `POSTGRES_URL` is configured.
 * - Fails safely with HTTP 503 `STORAGE_UNAVAILABLE` on Vercel without durable storage configured.
 */
export async function GET(request: Request) {
  const started = Date.now();
  try {
    const { connection } = await authenticateMachineRequest(request);
    const url = new URL(request.url);
    const sinceRaw = Number(url.searchParams.get("since") || 0);
    const since = Number.isFinite(sinceRaw) ? Math.max(0, sinceRaw) : 0;
    const headOnly = url.searchParams.get("headOnly") === "1";
    const connStore = getConnectionsStore();

    if (isPostgresConfigured()) {
      const [sync, counts] = await Promise.all([
        pgPullSyncChanges({ sinceSeq: since, headOnly }),
        headOnly ? Promise.resolve(null) : pgGetEntityCounts(),
      ]);
      await connStore.recordActivity(connection.id, headOnly ? "cloud-sync.head" : "cloud-sync.pull", Date.now() - started);
      return NextResponse.json(
        {
          ok: true,
          sync,
          counts,
          storageMode: "postgres",
          serverTime: new Date().toISOString(),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const wsStore = getWorkspaceStore();
    const [sync, health] = await Promise.all([
      wsStore.getSyncState(since),
      wsStore.health(),
    ]);
    await connStore.recordActivity(connection.id, headOnly ? "cloud-sync.head" : "cloud-sync.pull", Date.now() - started);
    return NextResponse.json(
      {
        ok: true,
        sync: headOnly ? { ...sync, changes: [], conflicts: [] } : sync,
        counts: headOnly ? null : health.counts,
        storageMode: health.mode,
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
    const rawChanges = Array.isArray(body.changes) ? body.changes : [];
    const connStore = getConnectionsStore();
    const at = new Date().toISOString();

    if (isPostgresConfigured()) {
      const result = await pgPushSyncChanges({
        deviceId,
        changes: rawChanges as IncomingSyncChange[],
      });
      const counts = await pgGetEntityCounts();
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
          storageMode: "postgres",
          serverTime: at,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const wsStore = getWorkspaceStore();
    const result = await wsStore.pushSyncChanges(deviceId, rawChanges as never, principal);
    const health = await wsStore.health();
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
      {
        error: err instanceof Error ? err.message : "Sync push failed",
        code: err instanceof WorkspaceError ? err.code : "UNAUTHORIZED",
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
