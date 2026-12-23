import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";
import type { IntelligenceKind } from "@/lib/workspace/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const p = searchParams(request);
    const store = getWorkspaceStore();
    const kind = (p.get("kind") as IntelligenceKind) || undefined;
    const projectId = p.get("projectId") || undefined;
    const search = p.get("q") || undefined;
    const includeSuperseded = p.get("superseded") === "true";
    const [docs, intelligence] = await Promise.all([
      store.listDocs({ projectId, search }, principal),
      store.listIntelligence({ kind, projectId, search, includeSuperseded }, principal),
    ]);
    return wsJson({ docs, intelligence });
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

    if (body.action === "supersede" && typeof body.priorId === "string") {
      const result = await store.supersedeIntelligence(
        body.priorId,
        {
          title: typeof body.title === "string" ? body.title : undefined,
          content: typeof body.content === "string" ? body.content : "",
          summary: typeof body.summary === "string" ? body.summary : undefined,
          verification: "verified",
          preventionFix: typeof body.preventionFix === "string" ? body.preventionFix : undefined,
        },
        principal,
      );
      return wsJson(result, 201);
    }

    if (body.action === "delete_doc" && typeof body.id === "string") {
      return wsJson(await store.deleteDoc(body.id, principal));
    }
    if (body.action === "get_section" && typeof body.id === "string" && typeof body.heading === "string") {
      return wsJson(await store.getDocSection(body.id, body.heading, principal));
    }
    if (body.action === "patch_section" && typeof body.id === "string" && typeof body.heading === "string") {
      const doc = await store.patchDocSection(
        body.id,
        {
          heading: body.heading,
          content: typeof body.content === "string" ? body.content : "",
          expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
          summary: typeof body.summary === "string" ? body.summary : undefined,
        },
        principal,
      );
      return wsJson({ doc });
    }

    if (body.entity === "doc") {
      if (typeof body.id === "string") {
        const doc = await store.updateDoc(body.id, body as never, principal);
        return wsJson({ doc });
      }
      const doc = await store.createDoc(
        {
          title: typeof body.title === "string" ? body.title : "",
          content: typeof body.content === "string" ? body.content : "",
          projectId: typeof body.projectId === "string" ? body.projectId : null,
          parentId: typeof body.parentId === "string" ? body.parentId : null,
          scope: body.scope === "project" ? "project" : "global",
          tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
          source: typeof body.source === "string" ? body.source : undefined,
          verification: typeof body.verification === "string" ? (body.verification as never) : "unverified",
        },
        principal,
      );
      return wsJson({ doc }, 201);
    }

    const item = await store.createIntelligence(
      {
        kind: (typeof body.kind === "string" ? body.kind : "memory") as IntelligenceKind,
        title: typeof body.title === "string" ? body.title : "",
        content: typeof body.content === "string" ? body.content : "",
        summary: typeof body.summary === "string" ? body.summary : undefined,
        scope: body.scope === "project" ? "project" : "global",
        projectId: typeof body.projectId === "string" ? body.projectId : null,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        precedence: typeof body.precedence === "string" ? (body.precedence as never) : undefined,
        verification: typeof body.verification === "string" ? (body.verification as never) : "unverified",
        errorSignature: typeof body.errorSignature === "string" ? body.errorSignature : null,
        rootCause: typeof body.rootCause === "string" ? body.rootCause : null,
        preventionFix: typeof body.preventionFix === "string" ? body.preventionFix : null,
      },
      principal,
    );
    return wsJson({ item }, 201);
  } catch (error) {
    return wsError(error);
  }
}
