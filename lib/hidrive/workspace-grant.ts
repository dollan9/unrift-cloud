import type {PoolClient} from "pg";
import {randomUUID} from "node:crypto";
import {pgQuery} from "@/lib/storage/pg";
import {WorkspaceError} from "@/lib/workspace/types";
import {archiveClient,lockGrant,unlockGrant} from "@/lib/knowledge-archive/provider";
import type {HiDriveClient} from "./client";

export interface WorkspaceHiDrive {client:HiDriveClient;home:string;accountRef:string;archiveId:string;assertActive:(tx?:PoolClient)=>Promise<void>}
const unavailable=()=>new WorkspaceError("HIDRIVE_UNAVAILABLE","Private HiDrive storage is unavailable or busy. Check the owner connection and retry.",503);
/** Server only. Shared with the archive lease: a quota read, binary write, and scheduled worker cannot race an OAuth refresh. */
export async function withWorkspaceHiDriveGrant<T>(fn:(session:WorkspaceHiDrive)=>Promise<T>):Promise<T>{
 const lease=randomUUID();
 const row=(await pgQuery("UPDATE knowledge_archive_state SET lease_id=$2,lease_until=now()+interval '120 seconds' WHERE workspace_id=$1 AND enabled AND encrypted_grant IS NOT NULL AND (lease_until IS NULL OR lease_until<now()) RETURNING encrypted_grant,grant_epoch,account_ref,archive_id,remote_dir",["ws_default",lease])).rows[0];
 if(!row)throw unavailable();
 const assertActive=async(tx?:PoolClient)=>{
  const sql="SELECT 1 FROM knowledge_archive_state WHERE workspace_id=$1 AND lease_id=$2 AND grant_epoch=$3 AND enabled AND lease_until>now()",args=["ws_default",lease,row.grant_epoch];
  if(!(tx?await tx.query(sql+" FOR SHARE",args):await pgQuery(sql,args)).rowCount)throw unavailable();
 };
 try{
  const grant=unlockGrant(row.encrypted_grant),client=archiveClient(grant,async refreshed=>{
    const persisted=await pgQuery("UPDATE knowledge_archive_state SET encrypted_grant=$4 WHERE workspace_id=$1 AND lease_id=$2 AND grant_epoch=$3 AND enabled AND lease_until>now()",["ws_default",lease,row.grant_epoch,lockGrant(refreshed)]);
    if(!persisted.rowCount)throw unavailable();
  },{assertActive});
  const me=await client.archiveHome();
  if(me.account!==row.account_ref||me.home+"/UNRIFT/ai-knowledge-archive-v1"!==row.remote_dir)throw unavailable();
  const stat=await client.stat(me.home);if(stat.type!=="dir"||stat.id!==row.account_ref)throw unavailable();
  const value=await fn({client,home:me.home,accountRef:me.account,archiveId:row.archive_id,assertActive});
  await assertActive();return value;
 }catch(e){if(e instanceof WorkspaceError)throw e;throw unavailable();}
 finally{await pgQuery("UPDATE knowledge_archive_state SET lease_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND lease_id=$2",["ws_default",lease]);}
}
