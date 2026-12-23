import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth/config";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { connection } = await authenticateMachineRequest(request);
    const connStore = getConnectionsStore();
    const wsStore = getWorkspaceStore();
    const authConfig = getAuthConfig();
    const [device, wsHealth] = await Promise.all([
      connStore.getDesktopDeviceByConnection(connection.id),
      wsStore.health(),
    ]);
    return NextResponse.json(
      {
        connectionId: connection.id,
        assistantId: connection.assistantId,
        status: connection.status,
        accountName: authConfig?.accountName ?? process.env.AUTH_ACCOUNT_NAME?.trim() ?? "Owner",
        accountEmail: authConfig?.accountEmail ?? process.env.AUTH_ACCOUNT_EMAIL?.trim() ?? "owner@unrift.local",
        workspaceId: device?.workspaceId ?? "ws_default",
        workspaceName: device?.workspaceName ?? "Default Workspace",
        device,
        syncSeq: wsHealth.syncSeq,
        counts: wsHealth.counts,
        storageMode: wsHealth.mode,
        serverTime: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unauthorized" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
