import manifest from "./native-recovery-kinds.json";
export type NativeColumn={name:string;type:string;nullable:boolean};
type NativeSchema={kind:string;table:string;key:string;columns:NativeColumn[];parents:{table:string;column:string;key:string}[];immutable:boolean};
export const NATIVE_SCHEMA:Readonly<Record<string,NativeSchema>>=manifest;
export const NATIVE_KINDS=Object.keys(NATIVE_SCHEMA);
const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
export function nativeSchema(kind:string){return own(NATIVE_SCHEMA,kind)?NATIVE_SCHEMA[kind]:undefined;}
const privateText=/^(private|local([_-]only)?|personal|agent[_ -]?private|protected|confidential|restricted|secret|dm|direct[_ -]?message|chat[_ -]?transcript|private[_ -]?(?:chat|memory))$/i;
const unsafeKey=/(password|passwd|secret|credential|token|keymaterial|authorization|apikey|privatekey|connectionstring|sessioncookie|externalconnections|localpath|locked systems)/i;
const secret=/(?:-----BEGIN [^-\n]*PRIVATE KEY-----|\bBearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-[A-Za-z0-9]|AKIA[A-Z0-9]|xox[baprs]-|uinv_|uc(?:r|_code)?_|uagt_|urt_|eyJ[A-Za-z0-9._-]{12,}\.|AIza)[A-Za-z0-9_=-]{8,}|\b(?:pass(?:word|wd)|refresh[_ -]?token|access[_ -]?token|api[_ -]?key|client[_ -]?secret|authorization|connection[_ -]?string)\s*["']?\s*[:=]\s*["']?[^\s,;]{3,}|\b(?:postgres(?:ql)?|mysql|https?):\/\/[^\s/@:]+:[^\s/@]+@)/i;
const path=/^(?:[a-z]:[\\/]|file:\/\/|\\\\|~[\\/]|\/(?:home|Users|root|tmp|var|etc|opt|mnt|media|run|srv|dev|proc|sys|usr|bin|sbin|boot)(?:\/|$))/i;
const norm=(k:string)=>k.toLowerCase().replace(/[-_ ]/g,"");
function safe(value:unknown,level=0):boolean{
 if(level>32)return false;
 if(value===null||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isFinite(value);
 if(typeof value==="string"){
  if(secret.test(value)||path.test(value))return false;
  // Nested JSON strings are not a bypass for structured privacy or credentials.
  if(/^[\[{]/.test(value.trim())&&value.trim().length<32*1024*1024){
   let parsed:unknown;try{parsed=JSON.parse(value);}catch{return true;}return safe(parsed,level+1);
  }
  return true;
 }
 if(Array.isArray(value))return value.every(v=>safe(v,level+1));
 if(!value||typeof value!=="object")return false;
 return Object.entries(value).every(([key,v])=>{
  const k=norm(key);
  if(unsafeKey.test(k)||["__proto__","prototype","constructor"].includes(key))return false;
  if(["private","isprivate","localonly","islocalonly","protected","owneronly","personal"].includes(k)&&[true,1,"true"].includes(v as never))return false;
  if(["isshared","shared"].includes(k)&&[false,0,"false"].includes(v as never))return false;
  if(["scope","visibility","sensitivity","classification","audience","privacy","category","source","sourcetype","kind","tags","labels"].includes(k)&&(Array.isArray(v)?v:[v]).some(x=>typeof x==="string"&&privateText.test(x)))return false;
  return safe(v,level+1);
 });
}
/** Project known native rows only. Reject the unsafe record rather than replacing secret or private data with a misleading partial revision. */
export function projectNative(kind:string,raw:Record<string,unknown>):Record<string,unknown>|null{
 const schema=nativeSchema(kind);if(!schema||!raw||Array.isArray(raw))return null;
 const fields=new Set(schema.columns.map(c=>c.name==="version"?"native_version":c.name));
 // Authoritative Cloud version is envelope bookkeeping, distinct from SQLite's native_version.
 const extra=new Set(["id","project_id","projectId","version","localOnly"]);
 if(Object.keys(raw).some(k=>!fields.has(k)&&!extra.has(k)))return null;
 if(!safe(raw))return null;
 const data:Record<string,unknown>={};
 for(const c of schema.columns){
  const k=c.name==="version"?"native_version":c.name;
  const v=raw[k];
  if(v===undefined||v===null){if(!c.nullable)return null;data[k]=null;continue;}
  if(c.type==="TEXT"&&typeof v!=="string"||c.type==="INTEGER"&&!Number.isSafeInteger(v)||c.type==="REAL"&&(typeof v!=="number"||!Number.isFinite(v)))return null;
  if(!["TEXT","INTEGER","REAL"].includes(c.type))return null;
  if(k.endsWith("_json")){
   try{if(!safe(JSON.parse(String(v))))return null;}catch{return null;}
  }
  data[k]=v;
 }
 const primary=data[schema.key];if(typeof primary!=="string"||!primary||raw.id!==undefined&&raw.id!==primary)return null;
 data.id=primary;
 if(raw.project_id!==undefined&&raw.project_id!==null&&!schema.columns.some(c=>c.name==="project_id")&&kind!=="native_knowledge_version")return null;
 if(raw.project_id!==undefined){if(raw.project_id!==null&&typeof raw.project_id!=="string")return null;data.project_id=raw.project_id;}
 if(raw.projectId!==undefined&&raw.projectId!==null&&raw.projectId!==data.project_id)return null;
 if(kind==="native_scheduled_automation")data.enabled=0; // Recovered configuration must never resume automatically.
 return data;
}
export function nativeScope(kind:string,mode:"read"|"write"):string|null{
 if(!nativeSchema(kind))return null;
 const category=kind==="native_scheduled_automation"?"automations":kind==="native_core_handoff"?"continuity":kind.startsWith("native_project_")||kind.startsWith("native_plan")?"project":"knowledge";
 return category+":"+(category==="automations"&&mode==="write"?"execute":mode);
}
export function parentNativeKind(table:string):string|null{
 return table==="projects"?"project":NATIVE_KINDS.find(k=>NATIVE_SCHEMA[k]!.table===table)??null;
}
