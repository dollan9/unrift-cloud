import { NextResponse } from "next/server";
import { originGuard } from "@/lib/api/respond";
import { getConnectionsStore } from "@/lib/connections/store";
import { resolvePrincipal } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    await resolvePrincipal();
    const { id } = await params;
    const device = await getConnectionsStore().revokeDesktopDevice(id);
    return NextResponse.json({ ok: true, device });
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not revoke device" },
      { status },
    );
  }
}
