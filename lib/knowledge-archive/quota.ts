import {HiDriveClient} from "@/lib/hidrive/client";
import {verifiedArchiveBytes} from "./usage";
import {withWorkspaceHiDriveGrant} from "@/lib/hidrive/workspace-grant";
import {readRootQuota} from "@/lib/hidrive/quota";
import type {StoredHiDriveTokens} from "@/lib/hidrive/token-store";

/** A valid access token needs no lease. Refresh only while owning the same lease as the archive worker. */
export async function readArchiveQuota(grant:StoredHiDriveTokens,usage:{dir:string;verified:number}|null){
  const read=async(t:StoredHiDriveTokens)=>{
    const client=new HiDriveClient({accessToken:t.accessToken,timeoutMs:4000});
    const [quota,bytes]=await Promise.all([readRootQuota(t),usage?verifiedArchiveBytes(client,usage.dir,usage.verified).catch(()=>null):Promise.resolve(null)]);
    return {quota,bytes};
  };
  if(grant.accessToken&&grant.accessTokenExpiresAt>Date.now()+10_000)return read(grant);
  try{return await withWorkspaceHiDriveGrant(async({client,home})=>{
    const [quota,bytes]=await Promise.all([client.rootPackageQuota().catch(()=>null),usage&&usage.dir===home+"/UNRIFT/ai-knowledge-archive-v1"?verifiedArchiveBytes(client,usage.dir,usage.verified).catch(()=>null):Promise.resolve(null)]);
    return {quota,bytes};
  });}catch{return {quota:null,bytes:null};}
}
