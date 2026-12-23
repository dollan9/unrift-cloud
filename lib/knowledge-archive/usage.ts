import {HiDriveClient,type HiDriveEntry} from "@/lib/hidrive/client";
import {name} from "./contract";

/** Count only the immutable identity and readback-verified segment/receipt pairs. */
export async function verifiedArchiveBytes(client:Pick<HiDriveClient,"list">,dir:string,verified:number):Promise<number|null>{
  if(!/^\/users\/[^/]+\/UNRIFT\/ai-knowledge-archive-v1$/.test(dir)||!Number.isSafeInteger(verified)||verified<0||verified>499)return null;
  const expected=new Set(["archive-identity.json"]);
  for(let i=1;i<=verified;i++){expected.add(name(i));expected.add(name(i).replace("segment-","receipt-"));}
  let offset=0,total:number|null=null,bytes=0;
  const seen=new Set<string>();
  const add=(e:HiDriveEntry)=>{
    if(!expected.has(e.name))return true;
    if(seen.has(e.name)||e.type!=="file"||e.path!==`${dir}/${e.name}`||e.size===null||!Number.isSafeInteger(e.size)||e.size<0)return false;
    seen.add(e.name);bytes+=e.size;return Number.isSafeInteger(bytes);
  };
  for(let page=0;page<5;page++){
    const result=await client.list(dir,{offset,limit:200,sort:"name"});
    if(total!==null&&total!==result.totalMembers)return null;
    total=result.totalMembers;
    if(!Number.isSafeInteger(total)||total>1000||total<expected.size||result.entries.some(e=>!add(e)))return null;
    if(result.nextOffset===null)return seen.size===expected.size&&offset+result.entries.length===total?bytes:null;
    if(result.nextOffset!==offset+result.entries.length||result.nextOffset<=offset)return null;
    offset=result.nextOffset;
  }
  return null;
}
