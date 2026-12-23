import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/current";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { getPrivateObject } from "@/lib/storage/blob";
import { isPostgresConfigured } from "@/lib/storage/pg";
import {getHiDriveArtifact} from "@/lib/storage/hidrive-artifacts";
import {createHash} from "node:crypto";
import { pgGetEntityById,pgGetStoredObject } from "@/lib/storage/pg-sync-repo";
import { getWorkspaceStore } from "@/lib/workspace";
import { assertProjectAccess, assertScope, OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { WorkspaceError, type Principal,type ArtifactRecord } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration=60;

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
 * Verifies principal project access before verified HiDrive readback or a legacy object read.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const principal = await resolvePrincipal(request);
    const { id } = await context.params;
    const notFound=()=>new WorkspaceError("NOT_FOUND","Artifact not found or unavailable to this project.",404);
    let bytes:Buffer,filename:string,mimeType:string;
    if(isPostgresConfigured()){
      const meta=await pgGetStoredObject(id);if(!meta||!meta.project_id||(principal.allowedProjectIds!==null&&!principal.allowedProjectIds.includes(meta.project_id)))throw notFound();
      assertProjectAccess(principal,meta.project_id);
      const row=await pgGetEntityById<ArtifactRecord>("artifact",id);
      if(!row||row.deleted||row.project_id!==meta.project_id||row.payload.projectId!==meta.project_id)throw notFound();
      if(meta.storage_provider==="hidrive")bytes=await getHiDriveArtifact(id,meta);
      else bytes=await getPrivateObject({provider:meta.storage_provider,objectKey:meta.object_key});
      if(bytes.length!==Number(meta.size_bytes)||createHash("sha256").update(bytes).digest("hex")!==meta.sha256)throw new WorkspaceError("ARTIFACT_INTEGRITY","Stored content does not match the recorded receipt.",502);
      filename=meta.filename;mimeType=meta.mime_type;
    }else{
      const artifact=(await getWorkspaceStore().listArtifacts(undefined,principal)).find(a=>a.id===id);if(!artifact)throw notFound();
      assertProjectAccess(principal,artifact.projectId);
      const parsed=new URL(artifact.pathOrUrl,"http://localhost");
      bytes=await getPrivateObject({provider:parsed.searchParams.get("provider")??"",objectKey:parsed.searchParams.get("key")??""});filename=artifact.name;mimeType=artifact.mimeType||"application/octet-stream";
    }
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
    const status=err instanceof WorkspaceError?err.status:500;
    const code=err instanceof WorkspaceError?err.code:"ERROR";
    const publicErrors:Record<string,string>={UNAUTHORIZED:"Authentication required.",FORBIDDEN:"Not authorized for this project or operation.",NOT_FOUND:"Artifact or project not found.",HIDRIVE_INTEGRITY:"The private artifact could not be verified.",ARTIFACT_INTEGRITY:"The stored bytes do not match the recorded receipt.",HIDRIVE_UNAVAILABLE:"Private HiDrive storage is unavailable or busy. Check the owner connection and retry.",STORAGE_UNAVAILABLE:"Private storage is unavailable.",VALIDATION:status===413?"File exceeds the upload limit.":"Invalid artifact request.",INVALID_INPUT:"Invalid artifact metadata."};
    return NextResponse.json({error:publicErrors[code]??"Private artifact download failed.",code:Object.hasOwn(publicErrors,code)?code:"STORAGE_ERROR"},{status,headers:{"Cache-Control":"no-store"}});
  }
}
