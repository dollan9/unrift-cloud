import {createHash} from "node:crypto";
export const FORMAT="unrift.shared-knowledge.v1", MAX_BYTES=32*1024*1024;
export const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
export function stable(x:unknown):string {
  if(Array.isArray(x))return "["+x.map(stable).join(",")+"]";
  if(x && typeof x==="object")return "{"+Object.entries(x).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+":"+stable(v)).join(",")+"}";
  return JSON.stringify(x);
}
const intel="kind scope title content summary tags precedence provenance confidence verification supersedesId supersededById errorSignature rootCause preventionFix";
const FIELDS:Record<string,string>=Object.assign(Object.fromEntries(["memory","skill","rule","lesson","decision","mistake","solution","software","domain","blueprint","preference"].map(k=>[k,intel])),{
 project:"name slug description objective requirements specifications status priority tags rules preferences",
 task:"key parentTaskId milestoneId title description status priority labels cycle dueDate estimateHours repoBranch commitSha prNumber acceptanceCriteria dependencyIds blockerReason relatedKnowledgeIds relatedRuleIds relatedSkillIds relatedDecisionIds",
 document:"scope parentId title slug content tags backlinks confidence verification supersedesId supersededById currentVersion",
 milestone:"title description status order dueDate",graph_node:"entityType entityRefId label summary",graph_edge:"sourceId targetId relationType weight",
 checkpoint:"label summary status completedTaskIds remainingTaskIds commitSha branch verificationPassed",
 handoff:"sourceAssistant targetAssistant taskId completedActions currentState verificationResults unresolvedIssues knownRisks nextSteps knowledgeRefs checkpointId"
});
export const KINDS=Object.keys(FIELDS);
const privateValue=/^(private|local([_-]only)?|personal|agent|internal[_ -]?only|owner[_ -]?only|agent[_ -]?private|protected|confidential|restricted|secret|dm|direct[_ -]?message)$/i;
const secret=/(?:-----BEGIN [^-\n]*PRIVATE KEY-----|\bBearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-[A-Za-z0-9]|AKIA[A-Z0-9]|xox[baprs]-|uinv_|uc(?:r|_code)?_|uagt_|urt_|eyJ[A-Za-z0-9._-]{12,}\.|AIza)[A-Za-z0-9_=-]{8,}|\b(?:pass(?:word|wd)|refresh[_ -]?token|access[_ -]?token|api[_ -]?key|client[_ -]?secret|authorization|connection[_ -]?string)\s*["']?\s*[:=]\s*["']?[^\s,;]{3,}|\b(?:postgres(?:ql)?|mysql|https?):\/\/[^\s/@:]+:[^\s/@]+@)/i;
export interface Source {kind:string;id:string;project:string|null;version:number;deleted:boolean;payload:Record<string,unknown>}
export interface Entry {kind:string;id:string;project:string|null;version:number;op:"upsert"|"delete";data?:Record<string,unknown>}
function maybeJson(value:unknown){if(typeof value!=="string"||value.length>65536)return null;try{return JSON.parse(value);}catch{return null;}}
export function markedPrivate(p:Record<string,unknown>){
  const metadata=[p,p.metadata,p.meta,maybeJson(p.metadata_json),maybeJson(p.metadataJson)].filter(v=>v && typeof v==="object") as Record<string,unknown>[];
  return metadata.some(m=>Object.entries(m).some(([k,v])=>{
    const f=k.toLowerCase().replace(/[-_ ]/g,"");
    if(["isshared","shared"].includes(f))return v===false||v===0||v==="false";
    if(["private","isprivate","localonly","islocalonly","protected","owneronly","personal"].includes(f))return v===true||v===1||v==="true";
    return ["scope","visibility","sensitivity","classification","audience","privacy","category","source","sourcetype","kind","tags","labels"].includes(f) && (Array.isArray(v)?v:[v]).some(x=>typeof x==="string"&&(privateValue.test(x)||/^(private[_ -]?chat|private[_ -]?memory|chat[_ -]?transcript)$/i.test(x)));
  }));
}
export function share(row:Source):{record?:Entry;withheld:boolean}{
  if(!Object.hasOwn(FIELDS,row.kind) || row.deleted)return {withheld:false};
  const p=row.payload??{};
  if(markedPrivate(p)|| (row.kind==="memory"&&!row.project&&p.scope!=="global"))return {withheld:true};
  const data:Record<string,unknown>={};
  for(const key of FIELDS[row.kind]!.split(" ")){
    const val=p[key];
    if(typeof val==="string"||typeof val==="boolean"||typeof val==="number"||val===null || (Array.isArray(val)&&val.every(x=>typeof x==="string")))data[key]=val;
  }
  const record:Entry={kind:row.kind,id:row.id,project:row.project,version:row.version,op:"upsert",data};
  return secret.test(stable(record))?{withheld:true}:{record,withheld:false};
}
export interface Segment {format:typeof FORMAT;workspace:"ws_default";archiveId:string;index:number;previous:string|null;kind:"snapshot"|"seal"|"delta";seq:number;records:Entry[]}
export function name(index:number){if(!Number.isSafeInteger(index)||index<1||index>999999999999)throw Error("Archive index outside supported range.");return "segment-"+String(index).padStart(12,"0")+".json";}
