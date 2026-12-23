import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth/config";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getConnectionsStore } from "@/lib/connections/store";
import { WorkspaceError, type DesktopSyncConfig } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const started = Date.now();
  try {
    const { connection } = await authenticateMachineRequest(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const installationId = String(body.installationId ?? body.deviceId ?? "").trim();
    if (!installationId) {
      return NextResponse.json({ error: "installationId is required" }, { status: 400 });
    }
    const authConfig = getAuthConfig();
    const store = getConnectionsStore();
    const device = await store.registerDesktopDevice({
      connectionId: connection.id,
      installationId,
      deviceId: typeof body.deviceId === "string" ? body.deviceId : undefined,
      accountName: authConfig?.accountName ?? process.env.AUTH_ACCOUNT_NAME?.trim() ?? "Owner",
      accountEmail: authConfig?.accountEmail ?? process.env.AUTH_ACCOUNT_EMAIL?.trim() ?? "owner@unrift.local",
      workspaceId: "ws_default",
      workspaceName: "Default Workspace",
      name: typeof body.name === "string" ? body.name : connection.name,
      platform: typeof body.platform === "string" ? body.platform : "linux",
      appVersion: typeof body.appVersion === "string" ? body.appVersion : "1.0.3",
      syncConfig:
        body.syncConfig && typeof body.syncConfig === "object"
          ? (body.syncConfig as Partial<DesktopSyncConfig>)
          : undefined,
    });
    await store.recordActivity(connection.id, "device.register", Date.now() - started);
    return NextResponse.json(
      { ok: true, device },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Registration failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
