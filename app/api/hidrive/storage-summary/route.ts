import {cookies} from "next/headers";
import {getCurrentSession} from "@/lib/auth/current";
import {json} from "@/lib/api/respond";
import {HIDRIVE_TOKEN_COOKIE} from "@/lib/hidrive/config";
import {decryptTokenCookie,tokenKeyMaterial,type StoredHiDriveTokens} from "@/lib/hidrive/token-store";
import {archiveStatus} from "@/lib/knowledge-archive/engine";
import {unlockGrant} from "@/lib/knowledge-archive/provider";
import {pgQuery,isPostgresConfigured} from "@/lib/storage/pg";
import {readArchiveQuota} from "@/lib/knowledge-archive/quota";
import {readRootQuota} from "@/lib/hidrive/quota";
import type {HiDriveStorageSummary} from "@/lib/hidrive/storage-summary";

export const dynamic="force-dynamic",runtime="nodejs",maxDuration=45;
export async function GET(request:Request){
  if(!await getCurrentSession())return json({error:"Owner session required."},401);
  const output:HiDriveStorageSummary={archive:{status:"unknown",verifiedRecords:null,verifiedBytes:null,verifiedAt:null},quota:null,connection:"unknown"};
  let grant:StoredHiDriveTokens|null=null;
  let archiveGrantKnown=false;
  let usingArchiveGrant=false;
  let usage:{dir:string;verified:number}|null=null;
  if(isPostgresConfigured()){
    try {
      const [status,result]=await Promise.all([
        archiveStatus(),
        pgQuery("SELECT enabled,encrypted_grant FROM knowledge_archive_state WHERE workspace_id=$1",["ws_default"]),
      ]);
      output.archive.status=!status.enabled?"off":status.lastError?"retry":!status.baselineVerified?"preparing":status.caughtUp?"up_to_date":"syncing";
      output.archive.verifiedRecords=status.verifiedRecords??null;
      output.archive.verifiedAt=status.verifiedAt?new Date(status.verifiedAt).toISOString():null;
      const row=result.rows[0];
      archiveGrantKnown=true;
      if(row?.enabled){
        // Bound archive grant is authoritative. Never substitute a different browser account.
        output.connection="connected";
        usingArchiveGrant=true;
        if(row.encrypted_grant)grant=unlockGrant(row.encrypted_grant);
        if(new URL(request.url).searchParams.get("archiveBytes")==="1"&&status.folder)usage={dir:status.folder,verified:status.verified};
      }
    }catch{ /* no private error details leave the server */ }
  }else archiveGrantKnown=true;
  if(!grant&&archiveGrantKnown&&output.connection!=="connected"){
    try{
      const cookie=(await cookies()).get(HIDRIVE_TOKEN_COOKIE)?.value;
      if(cookie)grant=decryptTokenCookie(cookie,tokenKeyMaterial());
      output.connection=grant?"connected":"not_connected";
    }catch{/* unknown */}
  }
  if(grant)try{
    if(usingArchiveGrant){const result=await readArchiveQuota(grant,usage);output.quota=result.quota;output.archive.verifiedBytes=result.bytes;}
    else output.quota=await readRootQuota(grant);
  }catch{/* quota stays unknown */}
  return json(output);
}
