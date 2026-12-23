import {createHash} from "node:crypto";
import {promisify} from "node:util";
import {gzip,gunzip} from "node:zlib";
import {WorkspaceError} from "@/lib/workspace/types";

export const WIRE=4*1024*1024, PLAIN=32*1024*1024, CHUNK=2*1024*1024;
export const transport={protocolVersion:4,encodings:["gzip-base64","gzip-base64-chunk"],maxWireBytes:WIRE,maxUncompressedBytes:PLAIN,chunkBytes:CHUNK};
const zip=promisify(gzip),unzip=promisify(gunzip);
const invalid=(message:string)=>new WorkspaceError("INVALID_SYNC_TRANSPORT",message,400);
const large=()=>new WorkspaceError("SYNC_RECORD_TOO_LARGE","Record exceeds the negotiated transport limit; no cursor was advanced.",413);
function parsed(data:Buffer){try{
 const obj:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));if(typeof obj!=="object"||obj===null||Array.isArray(obj))throw Error();
 return obj as Record<string,unknown>;
}catch{throw invalid("Expected a UTF-8 JSON object.");}}
export async function readPush(req:Request){
 const limit=Math.ceil(4.5*1024*1024);
 if(Number(req.headers.get("content-length")||0)>limit)throw large();
 if(!req.body)throw invalid("Missing JSON body.");
 const reader=req.body.getReader(),pieces:Uint8Array[]=[];let size=0;
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>limit){await reader.cancel();throw large();}pieces.push(r.value);}}finally{reader.releaseLock();}
 const obj=parsed(Buffer.concat(pieces,size));
 if(!Object.hasOwn(obj,"encoding"))return obj;
 if(obj.encoding!=="gzip-base64" || typeof obj.data!=="string")throw invalid("Unsupported sync encoding.");
 if(size>WIRE)throw large();
 if(!obj.data||obj.data.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(obj.data))throw invalid("Invalid base64 data.");
 const compressed=Buffer.from(obj.data,"base64");if(compressed.toString("base64")!==obj.data)throw invalid("Invalid base64 data.");
 let plain:Buffer;try{plain=await unzip(compressed,{maxOutputLength:PLAIN});}catch(e){if((e as NodeJS.ErrnoException).code==="ERR_BUFFER_TOO_LARGE")throw large();throw invalid("Invalid gzip stream.");}
 const result=parsed(plain);
 if(Object.hasOwn(result,"encoding")||!Array.isArray(result.changes))throw invalid("Compressed sync body must contain a change list.");
 return result;
}
type Change={seq:number};
type Page={ok:boolean;sync:{changes:Change[];currentSeq:number;nextSeq?:number;hasMore?:boolean};[key:string]:unknown};
function parsePart(params:URLSearchParams){
 if(!["chunkSeq","chunkPart","chunkHash"].some(k=>params.has(k)))return null;
 const s=params.get("chunkSeq")??"",p=params.get("chunkPart")??"",hash=params.get("chunkHash")??"";
 if(!/^[1-9]\d{0,14}$/.test(s)||!/^\d{1,2}$/.test(p)||!/^[a-f0-9]{64}$/.test(hash))throw invalid("Invalid chunk request.");
 return {seq:Number(s),part:Number(p),hash};
}
export function chunkRequested(params:URLSearchParams){return parsePart(params)!==null;}
export async function encodePage(page:Page,params:URLSearchParams){
 const requested=parsePart(params),changes=page.sync.changes;
 const make=(count:number)=>count===changes.length?page:{...page,sync:{...page.sync,changes:changes.slice(0,count),nextSeq:changes[count-1]!.seq,hasMore:true}};
 // Bound even file-mode serialization: do not stringify a requested 500-row page before estimating its contents.
 let count=0,total=Buffer.byteLength(JSON.stringify({...page,sync:{...page.sync,changes:[]}}));
 if(total>PLAIN)throw large();
 for(const change of changes){const n=Buffer.byteLength(JSON.stringify(change));if(total+n+1>PLAIN)break;total+=n+1;count++;}
 if(!requested){
  for(;;){
   if(count===0&&changes.length)break;
   const body=JSON.stringify(make(count));
   if(Buffer.byteLength(body)<=PLAIN){
    const compressed=await zip(body,{level:5});
    if(42+4*Math.ceil(compressed.length/3)<=WIRE)return {encoding:"gzip-base64",data:compressed.toString("base64")};
   }
   if(count<2)break;count=Math.max(1,Math.floor(count/2));
  }
 }
 const change=changes[0];if(!change)throw requested?new WorkspaceError("SYNC_CHUNK_CHANGED","Requested record is no longer available.",409):large();
 if(requested&&change.seq!==requested.seq)throw new WorkspaceError("SYNC_CHUNK_CHANGED","Record sequence does not match; retry the original cursor.",409);
 const body=JSON.stringify(change),uncompressedBytes=Buffer.byteLength(body);if(uncompressedBytes>PLAIN)throw large();
 const compressed=await zip(body,{level:5});if(compressed.length>PLAIN)throw large();
 const sha256=createHash("sha256").update(compressed).digest("hex"),parts=Math.ceil(compressed.length/CHUNK),part=requested?.part??0;
 if(requested&&requested.hash!==sha256)throw new WorkspaceError("SYNC_CHUNK_CHANGED","Record digest changed; retry the original cursor.",409);
 if(part>=parts)throw invalid("Chunk index out of range.");
 const out={encoding:"gzip-base64-chunk",seq:change.seq,part,parts,sha256,compressedBytes:compressed.length,uncompressedBytes,data:compressed.subarray(part*CHUNK,(part+1)*CHUNK).toString("base64"),...(part===0?{meta:{...page,sync:{...page.sync,changes:[],nextSeq:change.seq,hasMore:change.seq<page.sync.currentSeq}}}:{})};
 if(Buffer.byteLength(JSON.stringify(out))>WIRE)throw large();
 return out;
}
