import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/current";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { putPrivateObject } from "@/lib/storage/blob";
import { isPostgresConfigured } from "@/lib/storage/pg";
import {ARTIFACT_LIMIT,putHiDriveArtifact} from "@/lib/storage/hidrive-artifacts";
import {originGuard} from "@/lib/api/respond";
import {requirePgIdentifier} from "@/lib/storage/pg-unicode";
import { getWorkspaceStore } from "@/lib/workspace";
import { assertScope, OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { WorkspaceError, type Principal } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const maxDuration=60;
const MAX_UPLOAD_BYTES=ARTIFACT_LIMIT,MAX_WIRE=4*Math.ceil(ARTIFACT_LIMIT/3)+65536;
async function boundedBody(req:Request){
 if(Number(req.headers.get("content-length")||0)>MAX_WIRE)throw new WorkspaceError("VALIDATION","Upload exceeds the wire limit.",413);
 const reader=req.body?.getReader();if(!reader)throw new WorkspaceError("VALIDATION","Request body required.",400);
 const chunks:Uint8Array[]=[];let n=0;try{for(;;){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>MAX_WIRE){await reader.cancel();throw new WorkspaceError("VALIDATION","Upload exceeds the wire limit.",413);}chunks.push(r.value);}}finally{reader.releaseLock();}
 return new Response(new Uint8Array(Buffer.concat(chunks,n)),{headers:{"content-type":req.headers.get("content-type")||""}});
}

async function resolvePrincipal(request: Request): Promise<Principal> {
  if (request.headers.get("authorization")?.startsWith("Bearer ")) {
    const { principal } = await authenticateMachineRequest(request);
    assertScope(principal, "files:write");
    return principal;
  }
  const session = await getCurrentSession();
  if (!session) throw new WorkspaceError("UNAUTHORIZED", "Authentication required", 401);
  if(!request.headers.get("origin")||originGuard(request))throw new WorkspaceError("FORBIDDEN","Same-origin owner request required.",403);
  return OWNER_PRINCIPAL;
}

/**
 * Authenticated private artifact upload backed by the workspace-bound private HiDrive grant (local bytes allowed only in explicit tests).
 * Accepts either multipart/form-data (`file`, `projectId`, `kind`) or JSON (`projectId`, `filename`, `contentType`, `base64`).
 */
export async function POST(request: Request) {
  try {
    const principal = await resolvePrincipal(request);
    const contentTypeHeader = request.headers.get("content-type") ?? "";
    const bounded=await boundedBody(request);
    let projectId = "";
    let filename = "artifact.bin";
    let mimeType = "application/octet-stream";
    let kind: "document" | "upload" | "artifact" | "report" | "screenshot" | "build" | "repo_file" = "upload";
    let bytes: Uint8Array;

    if (contentTypeHeader.includes("multipart/form-data")) {
      const form = await bounded.formData();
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
      const body = (await bounded.json().catch(() => null)) as Record<string, unknown> | null;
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
      if(b64.length>4*Math.ceil(MAX_UPLOAD_BYTES/3))throw new WorkspaceError("VALIDATION","File exceeds the upload limit.",413);
      if(b64.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(b64))throw new WorkspaceError("VALIDATION","Invalid base64 file data.",400);
      bytes = new Uint8Array(Buffer.from(b64, "base64"));
      if(Buffer.from(bytes).toString("base64")!==b64)throw new WorkspaceError("VALIDATION","Invalid base64 file data.",400);
    }

    if (!projectId) throw new WorkspaceError("VALIDATION", "projectId is required", 400);
    if (bytes.byteLength === 0) throw new WorkspaceError("VALIDATION", "Cannot upload empty file", 400);
    if (bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new WorkspaceError("VALIDATION", `File exceeds ${MAX_UPLOAD_BYTES} byte limit`, 413);
    }

    requirePgIdentifier(projectId,"projectId");requirePgIdentifier(filename,"filename");
    if(Buffer.byteLength(filename)>255||/[\/\\\u0000-\u001f\u007f]/.test(filename))throw new WorkspaceError("VALIDATION","Provide a filename without directory components or control characters.",400);
    if(!/^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i.test(mimeType))mimeType="application/octet-stream";
    const store = getWorkspaceStore();
    // Validate project exists & caller is authorized before writing bytes.
    projectId=(await store.getProject(projectId, principal)).id;
    if(isPostgresConfigured()){
      const result=await putHiDriveArtifact({projectId,filename,kind,mimeType,bytes},principal);
      return NextResponse.json(result,{status:201,headers:{"Cache-Control":"no-store"}});
    }

    const objectId = `art_${randomBytes(6).toString("hex")}`;
    const stored = await putPrivateObject({
      workspaceId: "ws_default",
      filename,
      contentType: mimeType,
      bytes,
    });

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
    const status=err instanceof WorkspaceError?err.status:500;
    const code=err instanceof WorkspaceError?err.code:"ERROR";
    const publicErrors:Record<string,string>={UNAUTHORIZED:"Authentication required.",FORBIDDEN:"Not authorized for this project or operation.",NOT_FOUND:"Artifact or project not found.",HIDRIVE_INTEGRITY:"The private artifact could not be verified.",ARTIFACT_INTEGRITY:"The stored bytes do not match the recorded receipt.",HIDRIVE_UNAVAILABLE:"Private HiDrive storage is unavailable or busy. Check the owner connection and retry.",STORAGE_UNAVAILABLE:"Private storage is unavailable.",VALIDATION:status===413?"File exceeds the upload limit.":"Invalid artifact request.",INVALID_INPUT:"Invalid artifact metadata."};
    return NextResponse.json({error:publicErrors[code]??"Private artifact upload failed.",code:Object.hasOwn(publicErrors,code)?code:"STORAGE_ERROR"},{status,headers:{"Cache-Control":"no-store"}});
  }
}
