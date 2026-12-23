import {cookies} from "next/headers";
import {getCurrentSession} from "@/lib/auth/current";
import {json,originGuard,readJson} from "@/lib/api/respond";
import {HIDRIVE_TOKEN_COOKIE} from "@/lib/hidrive/config";
import {decryptTokenCookie,tokenKeyMaterial} from "@/lib/hidrive/token-store";
import {archiveStatus,approveWorkspaceRecovery,disableArchive,enableArchive,runArchive} from "@/lib/knowledge-archive/engine";
export const dynamic="force-dynamic",runtime="nodejs",maxDuration=60;
export async function GET(){
  if(!await getCurrentSession())return json({error:"Owner session required."},401);
  try{return json(await archiveStatus());}catch{return json({error:"Archive status unavailable."},503);}
}
export async function POST(request:Request){
  if(!await getCurrentSession())return json({error:"Owner session required."},401);
  if(!request.headers.get("origin")||originGuard(request))return json({error:"Same-origin owner request required."},403);
  const body=await readJson<{action?:unknown}>(request);
  if(body?.action!=="enable"&&body?.action!=="enable_recovery"&&body?.action!=="disable")return json({error:"Choose enable, enable_recovery, or disable."},400);
  try{
    if(body.action==="disable"){await disableArchive();return json(await archiveStatus());}
    const upgrade=body.action==="enable_recovery";
    if(upgrade&&(await archiveStatus()).enabled){
      await approveWorkspaceRecovery();
      return json(await archiveStatus());
    }
    const cookie=(await cookies()).get(HIDRIVE_TOKEN_COOKIE)?.value;
    if(!cookie)return json({error:"Reconnect your HiDrive account first."},409);
    await enableArchive(decryptTokenCookie(cookie,tokenKeyMaterial()),{fullRecovery:upgrade});
    if(upgrade)await approveWorkspaceRecovery();
  }catch{return json({error:"Could not enable or update the archive. Check the HiDrive connection, writable private home, and database."},409);}
  try{return json(await runArchive());}catch{return json({...await archiveStatus(),error:"Archive enabled, but upload is not yet verified. Pending work will retry."},503);}
}
