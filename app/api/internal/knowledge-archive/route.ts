import {createHmac,timingSafeEqual} from "node:crypto";
import {json} from "@/lib/api/respond";
import {runArchive} from "@/lib/knowledge-archive/engine";
export const dynamic="force-dynamic", runtime="nodejs",maxDuration=60;
export async function POST(req:Request){
  const key=process.env.UNRIFT_API_TOKEN, time=req.headers.get("x-unrift-archive-time")??"", sig=req.headers.get("x-unrift-archive-signature")??"";
  if(!key||!/^\d{10}$/.test(time)||Math.abs(Date.now()/1000-Number(time))>90||!/^[a-f0-9]{64}$/.test(sig))return json({ok:false},401);
  const mac=createHmac("sha256",key).update("unrift.archive.tick.v1\n"+time).digest();
  if(!timingSafeEqual(mac,Buffer.from(sig,"hex")))return json({ok:false},401);
  // No caller-supplied target, records, credentials, or workspace selection.
  if(req.body && (await req.body.getReader().read()).value?.length)return json({ok:false},400);
  try{await runArchive();return json({ok:true});}catch{return json({ok:false,code:"ARCHIVE_PENDING"},503);}
}
