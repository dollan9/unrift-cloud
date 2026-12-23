import {HiDriveClient} from "@/lib/hidrive/client";
import {verifiedArchiveBytes} from "./usage";
import {randomUUID} from "node:crypto";
import {pgQuery} from "@/lib/storage/pg";
import {getHiDriveAccessToken} from "@/lib/hidrive/auth";
import {readRootQuota} from "@/lib/hidrive/quota";
import type {StoredHiDriveTokens} from "@/lib/hidrive/token-store";
import {lockGrant,unlockGrant} from "./provider";

/** A valid access token needs no lease. Refresh only while owning the same lease as the archive worker. */
export async function readArchiveQuota(grant:StoredHiDriveTokens,usage:{dir:string;verified:number}|null){
  const read=async(t:StoredHiDriveTokens)=>{
    const client=new HiDriveClient({accessToken:t.accessToken,timeoutMs:4000});
    const [quota,bytes]=await Promise.all([readRootQuota(t),usage?verifiedArchiveBytes(client,usage.dir,usage.verified).catch(()=>null):Promise.resolve(null)]);
    return {quota,bytes};
  };
  if(grant.accessToken&&grant.accessTokenExpiresAt>Date.now()+10_000)return read(grant);
  const lease=randomUUID();
  const result=await pgQuery("UPDATE knowledge_archive_state SET lease_id=$2,lease_until=now()+interval '90 seconds' WHERE workspace_id=$1 AND enabled AND encrypted_grant IS NOT NULL AND (lease_until IS NULL OR lease_until<now()) RETURNING encrypted_grant,grant_epoch",["ws_default",lease]);
  const row=result.rows[0];
  if(!row)return {quota:null,bytes:null}; // a worker owns the lease: do not race its refresh
  try{
    let current=unlockGrant(row.encrypted_grant);
    const token=await getHiDriveAccessToken({store:{kind:"file",read:async()=>current,clear:async()=>false,write:async next=>{
      const updated=await pgQuery("UPDATE knowledge_archive_state SET encrypted_grant=$3 WHERE workspace_id=$1 AND lease_id=$2 AND enabled AND grant_epoch=$4",["ws_default",lease,lockGrant(next),row.grant_epoch]);
      if(!updated.rowCount)throw Error("Archive lease lost.");
      current=next;
    }}});
    return read({...current,accessToken:token});
  }finally{
    await pgQuery("UPDATE knowledge_archive_state SET lease_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND lease_id=$2",["ws_default",lease]);
  }
}
