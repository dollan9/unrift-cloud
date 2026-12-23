import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/current";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getPrivateObject } from "@/lib/storage/blob";
import { isPostgresConfigured } from "@/lib/storage/pg";
import { pgGetStoredObject } from "@/lib/storage/pg-sync-repo";
import { getWorkspaceStore } from "@/lib/workspace";
import { assertProjectAccess, assertScope, OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { WorkspaceError, type Principal } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function resolvePrincipal(request: Request): Promise<Principal> {
  if (request.headers.get("authorization")?.startsWith("Bearer ")) {
    const { principal } = await authenticateMachineRequest(request);
    assertScope(principal, "files:read");
    return principal;
  }
  const session = await getCurrentSession();
  if (!session) throw new WorkspaceError("UNAUTHORIZED", "Authentication required", 401);
  return OWNER_PRINCIPAL;
}

/**
 * Authenticated private download proxy for stored cloud artifacts.
 * Verifies principal project access before fetching bytes from private Vercel Blob / local blob store.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const principal = await resolvePrincipal(request);
    const { id } = await context.params;
    const store = getWorkspaceStore();
    const artifacts = await store.listArtifacts(undefined, principal);
    const artifact = artifacts.find((a) => a.id === id);
    if (!artifact) {
      throw new WorkspaceError("NOT_FOUND", `Artifact not found or unauthorized: ${id}`, 404);
    }
    assertProjectAccess(principal, artifact.projectId);

    let provider = "";
    let objectKey = "";
    let filename = artifact.name;
    let mimeType = artifact.mimeType || "application/octet-stream";

    if (isPostgresConfigured()) {
      const meta = await pgGetStoredObject(id);
      if (!meta) throw new WorkspaceError("NOT_FOUND", "Stored object metadata missing", 404);
      provider = meta.storage_provider;
      objectKey = meta.object_key;
      filename = meta.filename;
      mimeType = meta.mime_type;
    } else {
      const parsed = new URL(artifact.pathOrUrl, "http://localhost");
      provider = parsed.searchParams.get("provider") ?? "";
      objectKey = parsed.searchParams.get("key") ?? "";
      if (!provider || !objectKey) {
        throw new WorkspaceError("NOT_FOUND", "Artifact does not reference a cloud blob object", 404);
      }
    }

    const bytes = await getPrivateObject({ provider, objectKey });
    const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 500;
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Download failed",
        code: err instanceof WorkspaceError ? err.code : "ERROR",
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
