#!/usr/bin/env node
// Offline reconstruction. Reads only dedicated archive objects. Does not connect to a DB or contact a provider.
import {open,readdir,link,unlink} from "node:fs/promises";
import {constants} from "node:fs";
import {join,dirname,resolve} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
const fmt="unrift.shared-knowledge.v1",ws="ws_default",limit=32*1024*1024;
const kinds=new Set("project task document milestone graph_node graph_edge checkpoint handoff memory skill rule lesson decision mistake solution software domain blueprint preference".split(" "));
const hash=b=>createHash("sha256").update(b).digest("hex");
async function read(dir,name){
 const h=await open(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const st=await h.stat();if(!st.isFile()||st.size>limit)throw Error("Invalid archive object size.");const bytes=await h.readFile();return {json:JSON.parse(bytes.toString("utf8")),digest:hash(bytes)};}finally{await h.close();}
}
export async function replay(directory,expectedIndex,expectedHash){
 const files=await readdir(directory);const marker=(await read(directory,"archive-identity.json")).json;
 if(marker.format!==fmt||marker.workspace!==ws||!marker.archiveId||!marker.account)throw Error("Invalid archive identity.");
 const receipts=files.filter(n=>/^receipt-\d{12}\.json$/.test(n)).sort(), latest=Number(receipts.at(-1)?.slice(8,20)??"0");
 const head=expectedIndex??latest;
 if(!Number.isSafeInteger(head)||head<1||head>latest||(expectedHash!==undefined&&!/^[a-f0-9]{64}$/.test(expectedHash)))throw Error("Expected archive head not available.");
 let prev=null,seq=0,sealed=false; const current=new Map();
 for(let i=1;i<=head;i++){
  const suffix=String(i).padStart(12,"0")+".json";
  const {json:s,digest}=await read(directory,"segment-"+suffix), receipt=(await read(directory,"receipt-"+suffix)).json;
  if(receipt.format!==fmt||receipt.index!==i||receipt.digest!==digest||s.format!==fmt||s.workspace!==ws||s.archiveId!==marker.archiveId||s.index!==i||s.previous!==prev||!Array.isArray(s.records)||!Number.isSafeInteger(s.seq)||s.seq<seq)throw Error("Archive identity, chain, or receipt mismatch at segment "+i);
  if(s.kind==="seal"&&!sealed&&s.records.length===0)sealed=true;
  else if((s.kind!=="snapshot"||sealed)&&(s.kind!=="delta"||!sealed))throw Error("Invalid baseline/delta order.");
  for(const r of s.records){
   if(!kinds.has(r.kind)||typeof r.id!=="string"||!r.id||!(r.project===null||typeof r.project==="string")||!Number.isInteger(r.version)||r.version<1)throw Error("Invalid record identity.");
   const key=JSON.stringify([r.kind,r.id]);
   if((current.get(key)?.version??0)>r.version)throw Error("Record version regression.");
   if(r.op==="delete")current.delete(key);
   else if(r.op==="upsert"&&r.data&&typeof r.data==="object"&&!Array.isArray(r.data))current.set(key,r);else throw Error("Invalid record operation.");
  }
  prev=digest;seq=s.seq;
 }
 if(!sealed||expectedHash!==undefined&&expectedHash!==prev)throw Error("Incomplete baseline or trusted head mismatch.");
 return {format:"unrift.shared-knowledge.recovery.v1",workspace:ws,archiveId:marker.archiveId,index:head,digest:prev,seq,records:[...current.values()]};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
 const [directory,output,index,head]=process.argv.slice(2);
 if(!directory||!output||Boolean(index)!==Boolean(head))throw Error("Usage: node scripts/restore-knowledge-archive.mjs FOLDER NEW_OUTPUT.json [VERIFIED_INDEX VERIFIED_SHA256]");
 const recovered=await replay(directory,index===undefined?undefined:Number(index),head),stage=join(dirname(resolve(output)),".unrift-recovery-"+randomUUID());
 const fd=await open(stage,"wx",0o600);try{try{await fd.writeFile(JSON.stringify(recovered)+"\n");await fd.sync();}finally{await fd.close();}await link(stage,output);}finally{await unlink(stage);}
 console.log("Restored",recovered.records.length,"shared records; verified",recovered.index,"segments. SHA256:",recovered.digest);
 }catch(e){console.error("Recovery failed:",e.message);process.exitCode=1;}
}
