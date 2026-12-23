import {createHash} from "node:crypto";
import {withWorkspaceHiDriveGrant,type WorkspaceHiDrive} from "@/lib/hidrive/workspace-grant";
import {HiDriveApiError} from "@/lib/hidrive/errors";
import {pgQuery,pgWorkspaceTransaction} from "./pg";
import {pgCommitEntityTx,pgGetEntityById,pgGetStoredObject} from "./pg-sync-repo";
import {stable} from "@/lib/knowledge-archive/contract";
import {assertProjectAccess,assertScope} from "@/lib/workspace/security";
import {WorkspaceError,type ArtifactRecord,type Principal} from "@/lib/workspace/types";
export const ARTIFACT_LIMIT=15*1024*1024;
const hash=(x:string|Uint8Array)=>createHash("sha256").update(x).digest("hex");
const integrity=()=>new WorkspaceError("HIDRIVE_INTEGRITY","Private artifact bytes or metadata could not be verified; no overwrite was attempted.",502);
const missed=()=>new WorkspaceError("NOT_FOUND","Artifact not found or unavailable to this project.",404);
type Input={projectId:string;filename:string;kind:ArtifactRecord["kind"];mimeType:string;bytes:Uint8Array};

async function readVerified(ctx:WorkspaceHiDrive,path:string,size:number,digest:string){
 if(!Number.isSafeInteger(size)||size<1||size>ARTIFACT_LIMIT)throw integrity();
 const info=await ctx.client.stat(path);if(info.type!=="file"||(info.size!==null&&info.size!==size))throw integrity();
 const res=await ctx.client.download(path),length=res.headers.get("content-length");
 if(!res.body||(length!==null&&Number(length)!==size)){await res.body?.cancel();throw integrity();}
 const out=Buffer.allocUnsafe(size),reader=res.body.getReader(),hasher=createHash("sha256");let seen=0;
 try{for(;;){const r=await reader.read();if(r.done)break;if(seen+r.value.length>size){await reader.cancel();throw integrity();}out.set(r.value,seen);seen+=r.value.length;hasher.update(r.value);}}finally{reader.releaseLock();}
 if(seen!==size||hasher.digest("hex")!==digest)throw integrity();return out;
}
async function immutable(ctx:WorkspaceHiDrive,path:string,bytes:Uint8Array,digest:string,mime:string){
 try{await readVerified(ctx,path,bytes.byteLength,digest);return;}catch(e){if(!(e instanceof HiDriveApiError)||e.status!==404)throw e;}
 try{await ctx.client.upload(path,new Uint8Array(bytes),{overwrite:false,contentType:mime});}catch(e){if(!(e instanceof HiDriveApiError)||e.status!==409)throw e;}
 await readVerified(ctx,path,bytes.byteLength,digest);
}
async function namespace(ctx:WorkspaceHiDrive,create:boolean){
 const parent=ctx.home+"/UNRIFT",dir=parent+"/artifacts-v1";
 if((await ctx.client.stat(parent)).type!=="dir")throw integrity();
 if(create)await ctx.client.archiveDirectory(dir);
 const info=await ctx.client.stat(dir);if(info.type!=="dir")throw integrity();
 const marker=Buffer.from(stable({format:"unrift.artifacts.v1",workspace:"ws_default",archiveId:ctx.archiveId,accountRef:ctx.accountRef}));
 try{await readVerified(ctx,dir+"/artifact-identity.json",marker.length,hash(marker));}
 catch(e){
  if(!(e instanceof HiDriveApiError)||e.status!==404||!create)throw e;
  // Foreign or manually populated directories are never adopted or overwritten.
  const list=await ctx.client.list(dir,{limit:1});
  if(list.entries.length||Number(list.totalMembers??0)>0)throw integrity();
  await immutable(ctx,dir+"/artifact-identity.json",marker,hash(marker),"application/json");
 }
 return dir;
}
function makeManifest(input:Omit<Input,"bytes">,sha256:string,sizeBytes:number,archiveId:string){
 const descriptor={format:"unrift.artifact.v1",workspace:"ws_default",archiveId,projectId:input.projectId,name:input.filename,kind:input.kind,mimeType:input.mimeType,sha256,sizeBytes};
 const id="art_"+hash(stable(descriptor)),key=id+"."+input.kind+".bin";
 return {id,key,body:Buffer.from(stable({...descriptor,id,objectKey:key}))};
}
export async function putHiDriveArtifact(input:Input,principal:Principal){
 assertScope(principal,"files:write");assertProjectAccess(principal,input.projectId);
 if(!input.bytes.length||input.bytes.length>ARTIFACT_LIMIT)throw new WorkspaceError("VALIDATION","Artifact exceeds size limits.",413);
 const sha256=hash(input.bytes),sizeBytes=input.bytes.length;
 return withWorkspaceHiDriveGrant(async ctx=>{
   const dir=await namespace(ctx,true),ref=makeManifest(input,sha256,sizeBytes,ctx.archiveId);
   await immutable(ctx,dir+"/"+ref.key,input.bytes,sha256,"application/octet-stream");
   await immutable(ctx,dir+"/"+ref.id+".json",ref.body,hash(ref.body),"application/json");
   await ctx.assertActive();
   const artifact=await pgWorkspaceTransaction(async tx=>{
    await ctx.assertActive(tx);
    const project=await pgGetEntityById("project",input.projectId,{client:tx,forUpdate:true});
    if(!project||project.deleted)throw missed();
    const art=await pgGetEntityById<ArtifactRecord>("artifact",ref.id,{client:tx,includeDeleted:true,forUpdate:true});
    if(art){const meta=(await tx.query("SELECT project_id,storage_provider,object_key,sha256,size_bytes FROM stored_objects WHERE workspace_id=$1 AND id=$2",["ws_default",ref.id])).rows[0];
     if(art.deleted||art.project_id!==input.projectId||!meta||meta.project_id!==input.projectId||meta.storage_provider!=="hidrive"||meta.object_key!==ref.key||meta.sha256!==sha256||Number(meta.size_bytes)!==sizeBytes)throw integrity();
     return art.payload;
    }
    const record:ArtifactRecord={id:ref.id,projectId:input.projectId,name:input.filename,kind:input.kind,location:"cloud",pathOrUrl:"/api/workspace/artifacts/"+ref.id+"/download",checksum:sha256,sizeBytes,mimeType:input.mimeType,branch:null,commitSha:null,prNumber:null,version:1,recordedBy:principal.name,createdAt:new Date().toISOString()};
    await tx.query("INSERT INTO stored_objects(id,workspace_id,project_id,storage_provider,object_key,filename,mime_type,size_bytes,sha256) VALUES($1,'ws_default',$2,'hidrive',$3,$4,$5,$6,$7)",[ref.id,input.projectId,ref.key,input.filename,input.mimeType,sizeBytes,sha256]);
    await pgCommitEntityTx(tx,{entityType:"artifact",entityId:ref.id,projectId:input.projectId,op:"upsert",version:1,payload:record as unknown as Record<string,unknown>,eventType:"artifact.registered",principal});
    return record;
   });
   return {ok:true,artifact,storage:{provider:"hidrive",sha256,sizeBytes}};
 });
}
export async function getHiDriveArtifact(id:string,meta:NonNullable<Awaited<ReturnType<typeof pgGetStoredObject>>>){
 const key=/^(art_[0-9a-f]{64})\.(document|upload|artifact|report|screenshot|build|repo_file)\.bin$/.exec(meta.object_key);
 if(!key||key[1]!==id||!meta.project_id)throw integrity();
 const kind=key[2] as ArtifactRecord["kind"];
 return withWorkspaceHiDriveGrant(async ctx=>{
  const dir=await namespace(ctx,false),size=Number(meta.size_bytes);
  const ref=makeManifest({projectId:meta.project_id!,filename:meta.filename,kind,mimeType:meta.mime_type},meta.sha256,size,ctx.archiveId);
  if(ref.id!==id)throw integrity();
  await readVerified(ctx,dir+"/"+id+".json",ref.body.length,hash(ref.body));
  return readVerified(ctx,dir+"/"+ref.key,size,meta.sha256);
 });
}
export async function artifactStorageStatus(){
 const r=(await pgQuery("SELECT enabled AND encrypted_grant IS NOT NULL AS configured,(SELECT max(created_at) FROM stored_objects WHERE workspace_id=$1 AND storage_provider='hidrive') AS verified FROM knowledge_archive_state WHERE workspace_id=$1",["ws_default"])).rows[0];
 return {configured:Boolean(r?.configured),lastVerified:r?.verified??null};
}
