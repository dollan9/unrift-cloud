import {HiDriveClient} from "@/lib/hidrive/client";
import {HiDriveApiError} from "@/lib/hidrive/errors";
import {decryptTokenCookie,encryptTokenCookie,tokenKeyMaterial,type StoredHiDriveTokens} from "@/lib/hidrive/token-store";
import {getHiDriveAccessToken} from "@/lib/hidrive/auth";
import {sha,MAX_BYTES} from "./contract";

export interface WriteTarget {verifyExisting(name:string,body:string):Promise<string>;putVerified(name:string,body:string):Promise<string>}
export const lockGrant=(t:StoredHiDriveTokens)=>encryptTokenCookie(t,tokenKeyMaterial());
export const unlockGrant=(s:string)=>decryptTokenCookie(s,tokenKeyMaterial());
export function archiveClient(initial:StoredHiDriveTokens,persist:(t:StoredHiDriveTokens)=>Promise<void>,opts:{fetchImpl?:typeof fetch;baseUrl?:string;assertActive?:()=>Promise<void>}={}){
  let current=initial;
  const store={kind:"file" as const, read:async()=>current,write:async(t:StoredHiDriveTokens)=>{await persist(t);current=t;},clear:async()=>false};
  let inFlight:Promise<string>|null=null;
  const get=async(forceRefresh=false)=>{
    await opts.assertActive?.();
    if(!inFlight)inFlight=getHiDriveAccessToken({store,forceRefresh,fetchImpl:opts.fetchImpl}).finally(()=>{inFlight=null;});
    return inFlight;
  };
  return new HiDriveClient({...opts,tokenProvider:()=>get(),refreshToken:()=>get(true),timeoutMs:25000});
}
export async function locate(client:HiDriveClient,grant:StoredHiDriveTokens){
  const me=await client.archiveHome();
  if(grant.alias && me.alias.toLowerCase()!==grant.alias.toLowerCase())throw Error("HiDrive account mismatch.");
  if(grant.scope && !grant.scope.split(/[ ,]+/).includes("rw"))throw Error("HiDrive grant does not include write access.");
  const root=await client.stat(me.home);if(root.type!=="dir" || root.id!==me.account || root.writable===false)throw Error("Verified HiDrive home is not writable.");
  const parent=me.home+"/UNRIFT",dir=parent+"/ai-knowledge-archive-v1";
  await client.archiveDirectory(parent);await client.archiveDirectory(dir);
  return {account:me.account,dir};
}
export function hiDriveTarget(client:HiDriveClient,dir:string):WriteTarget {
  function checked(file:string,body:string){if(!/^(?:(?:segment|receipt)-\d{12}|archive-identity)\.json$/.test(file)||Buffer.byteLength(body)>MAX_BYTES)throw Error("Invalid archive object.");return dir+"/"+file;}
  async function verifyExisting(file:string,body:string){
    const path=checked(file,body);
    const r=await client.download(path);
    if(!r.body||Number(r.headers.get("content-length")||0)>MAX_BYTES){await r.body?.cancel();throw Error("Archive readback size rejected.");}
    const reader=r.body.getReader(),expected=Buffer.from(body,"utf8");let n=0;
    for(;;){const x=await reader.read();if(x.done)break;const end=n+x.value.length;if(end>expected.length||!expected.subarray(n,end).equals(x.value)){await reader.cancel();throw Error("Immutable HiDrive object mismatch. No overwrite attempted.");}n=end;}
    if(n!==expected.length)throw Error("Truncated HiDrive readback.");return sha(body);

  }
  return {verifyExisting,async putVerified(file,body){
    // Never use PUT/overwrite/autoname. An ambiguous timeout is safely retried at this exact path.
    try{await client.upload(checked(file,body),body,{overwrite:false,contentType:"application/json"});}
    catch(e){if(!(e instanceof HiDriveApiError)||e.status!==409)throw e;}
    return verifyExisting(file,body);
  }};
}
