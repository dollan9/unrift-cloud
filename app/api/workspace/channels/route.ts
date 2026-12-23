import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const store = getWorkspaceStore();
    const p = searchParams(request);
    const channelId = p.get("channelId");
    if (channelId) {
      return wsJson({
        messages: await store.listMessages(channelId, principal, {
          afterId: p.get("afterId") || undefined,
          since: p.get("since") || undefined,
          threadRootId: p.get("threadRootId") || undefined,
          savedOnly: p.get("savedOnly") === "1" || p.get("savedOnly") === "true",
          search: p.get("q") || undefined,
          limit: p.get("limit") ? Number(p.get("limit")) : undefined,
        }),
      });
    }
    return wsJson({ channels: await store.listChannels(principal) });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal();
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const store = getWorkspaceStore();

    if (body.action === "create_channel") {
      const channel = await store.createChannel(
        {
          name: typeof body.name === "string" ? body.name : "",
          description: typeof body.description === "string" ? body.description : undefined,
          kind: typeof body.kind === "string" ? (body.kind as never) : undefined,
          projectId: typeof body.projectId === "string" ? body.projectId : null,
        },
        principal,
      );
      return wsJson({ channel }, 201);
    }

    if (body.action === "edit_message" && typeof body.messageId === "string" && typeof body.body === "string") {
      return wsJson({ message: await store.editMessage(body.messageId, body.body, principal) });
    }

    if (body.action === "delete_message" && typeof body.messageId === "string") {
      return wsJson(await store.deleteMessage(body.messageId, principal));
    }

    if (body.action === "toggle_flag" && typeof body.messageId === "string") {
      const field = body.field === "saved" ? "saved" : "pinned";
      return wsJson({ message: await store.toggleMessageFlag(body.messageId, field, principal) });
    }

    if (body.action === "promote" && typeof body.messageId === "string") {
      const target = (typeof body.target === "string" ? body.target : "task") as
        | "task"
        | "decision"
        | "memory"
        | "lesson"
        | "knowledge";
      const result = await store.promoteMessage(
        body.messageId,
        target,
        {
          projectId: typeof body.projectId === "string" ? body.projectId : null,
          title: typeof body.title === "string" ? body.title : undefined,
        },
        principal,
      );
      return wsJson(result, 201);
    }

    const result = await store.postMessage(
      {
        channelId: typeof body.channelId === "string" ? body.channelId : "",
        body: typeof body.body === "string" ? body.body : "",
        kind: typeof body.kind === "string" ? (body.kind as never) : undefined,
        threadRootId: typeof body.threadRootId === "string" ? body.threadRootId : null,
        clientEventId: typeof body.clientEventId === "string" ? body.clientEventId : null,
      },
      principal,
    );
    return wsJson(result, result.deduplicated ? 200 : 201);
  } catch (error) {
    return wsError(error);
  }
}
