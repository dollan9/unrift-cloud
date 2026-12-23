import { NextResponse } from "next/server";
import { originGuard } from "@/lib/api/respond";
import { getAgentsStore } from "@/lib/agents/store";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await resolvePrincipal(request);
    const { id } = await ctx.params;
    const avatar = await getAgentsStore().getAgentAvatar(id);
    if (!avatar) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(avatar.bytes), {
      status: 200,
      headers: {
        "Content-Type": avatar.mime,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal(request);
    if (principal.role !== "owner") {
      throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may upload agent avatars", 403);
    }
    const { id } = await ctx.params;
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new WorkspaceError("VALIDATION", "file upload is required", 400);
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const agent = await getAgentsStore().setAgentAvatar(id, bytes, file.type || "image/png");
    return wsJson({ agent });
  } catch (error) {
    return wsError(error);
  }
}
