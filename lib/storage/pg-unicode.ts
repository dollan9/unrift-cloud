import { WorkspaceError } from "@/lib/workspace/types";

// The Unicode flag matches lone surrogates, but NOT the halves of a valid astral scalar.
const unsupported = /[\u0000\uD800-\uDFFF]/u;
export function pgIndexText(value:string){return value.replace(/[\u0000\uD800-\uDFFF]/gu," ");}
export function requirePgIdentifier(value:string|null|undefined,field:string){
  if(value!==null&&value!==undefined&&(typeof value!=="string"||unsupported.test(value)))
    throw new WorkspaceError("INVALID_INPUT",field+" contains unsupported identifier characters.",400);
}
export function pgPayload(value:Record<string,unknown>){
  const original=JSON.stringify(value);
  // JSON.stringify is well-formed; problem code units always use an ASCII escape.
  if(!/\\u(?:0000|d[89a-f][0-9a-f]{2})/i.test(original))return {indexed:original,exact:null};
  let changed=false;
  function project(v:unknown):unknown{
    if(typeof v==="string"){if(!unsupported.test(v))return v;changed=true;return pgIndexText(v);}
    if(Array.isArray(v))return v.map(project);
    if(v===null||typeof v!=="object")return v;
    const entries=Object.entries(v),keys=new Set(entries.map(([k])=>k));
    return Object.fromEntries(entries.map(([key,item])=>{
      let k=key;
      if(unsupported.test(k)){
        changed=true;
        k="__unrift_index_key_"+Buffer.from(JSON.stringify(k)).toString("base64url");
        while(keys.has(k))k+="_";keys.add(k);
      }
      return [k,project(item)];
    }));
  }
  const indexed=project(JSON.parse(original));
  return changed?{indexed:JSON.stringify(indexed),exact:original}:{indexed:original,exact:null};
}
