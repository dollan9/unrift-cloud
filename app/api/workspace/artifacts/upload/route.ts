import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/current";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { putPrivateObject } from "@/lib/storage/blob";
import { isPostgresConfigured } from "@/lib/storage/pg";
import { pgInsertStoredObject } from "@/lib/storage/pg-sync-repo";
import { getWorkspaceStore } from "@/lib/workspace";
import { assertScope, OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { WorkspaceError, type Principal } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MiB

async function resolvePrincipal(request: Request): Promise<Principal> {
  if (request.headers.get("authorization")?.startsWith("Bearer ")) {
    const { principal } = await authenticateMachineRequest(request);
    assertScope(principal, "files:write");
    return principal;
  }
  const session = await getCurrentSession();
  if (!session) throw new WorkspaceError("UNAUTHORIZED", "Authentication required", 401);
  return OWNER_PRINCIPAL;
}

/**
 * Authenticated private artifact upload backed by private Vercel Blob (or explicit local blob store).
 * Accepts either multipart/form-data (`file`, `projectId`, `kind`) or JSON (`projectId`, `filename`, `contentType`, `base64`).
 */
export async function POST(request: Request) {
  try {
    const principal = await resolvePrincipal(request);
    const contentTypeHeader = request.headers.get("content-type") ?? "";
    let projectId = "";
    let filename = "artifact.bin";
    let mimeType = "application/octet-stream";
    let kind: "document" | "upload" | "artifact" | "report" | "screenshot" | "build" | "repo_file" = "upload";
    let bytes: Uint8Array;

    if (contentTypeHeader.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      projectId = String(form.get("projectId") ?? "").trim();
      const rawKind = String(form.get("kind") ?? "upload").trim();
      if (["document", "upload", "artifact", "report", "screenshot", "build", "repo_file"].includes(rawKind)) {
        kind = rawKind as typeof kind;
      }
      if (!(file instanceof File)) {
        throw new WorkspaceError("VALIDATION", "Missing file field in multipart upload", 400);
      }
      filename = file.name || "upload.bin";
      mimeType = file.type || "application/octet-stream";
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) throw new WorkspaceError("VALIDATION", "Invalid request body", 400);
      projectId = String(body.projectId ?? "").trim();
      filename = String(body.filename ?? "upload.bin").trim() || "upload.bin";
      mimeType = String(body.contentType ?? "application/octet-stream").trim();
      const rawKind = String(body.kind ?? "upload").trim();
      if (["document", "upload", "artifact", "report", "screenshot", "build", "repo_file"].includes(rawKind)) {
        kind = rawKind as typeof kind;
      }
      const b64 = String(body.base64 ?? "");
      if (!b64) throw new WorkspaceError("VALIDATION", "base64 content is required", 400);
      bytes = new Uint8Array(Buffer.from(b64, "base64"));
    }

    if (!projectId) throw new WorkspaceError("VALIDATION", "projectId is required", 400);
    if (bytes.byteLength === 0) throw new WorkspaceError("VALIDATION", "Cannot upload empty file", 400);
    if (bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new WorkspaceError("VALIDATION", `File exceeds ${MAX_UPLOAD_BYTES} byte limit`, 413);
    }

    const store = getWorkspaceStore();
    // Validate project exists & caller is authorized before writing bytes.
    await store.getProject(projectId, principal);

    const objectId = `art_${randomBytes(6).toString("hex")}`;
    const stored = await putPrivateObject({
      workspaceId: "ws_default",
      filename,
      contentType: mimeType,
      bytes,
    });

    if (isPostgresConfigured()) {
      await pgInsertStoredObject({
        id: objectId,
        projectId,
        storageProvider: stored.provider,
        objectKey: stored.objectKey,
        filename,
        mimeType,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
      });
    }

    const artifact = await store.registerArtifact(
      {
        id: objectId,
        projectId,
        name: filename,
        kind,
        location: "cloud",
        pathOrUrl: `/api/workspace/artifacts/${objectId}/download?provider=${encodeURIComponent(stored.provider)}&key=${encodeURIComponent(stored.objectKey)}`,
        checksum: stored.sha256,
        sizeBytes: stored.sizeBytes,
        mimeType,
      },
      principal,
    );

    return NextResponse.json(
      {
        ok: true,
        artifact,
        storage: {
          provider: stored.provider,
          objectKey: stored.objectKey,
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 500;
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Upload failed",
        code: err instanceof WorkspaceError ? err.code : "ERROR",
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
