import {createHash} from "node:crypto";
import {NATIVE_KINDS,projectNative} from "@/lib/storage/native-recovery";
export const FORMAT="unrift.shared-knowledge.v1", MAX_BYTES=32*1024*1024;
export const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
export function stable(x:unknown):string {
  if(Array.isArray(x))return "["+x.map(stable).join(",")+"]";
  if(x && typeof x==="object")return "{"+Object.entries(x).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+":"+stable(v)).join(",")+"}";
  return JSON.stringify(x);
}
const intel="kind scope title content summary tags precedence provenance confidence verification supersedesId supersededById errorSignature rootCause preventionFix";
const FIELDS:Record<string,string>=Object.assign(Object.fromEntries(["memory","skill","rule","lesson","decision","mistake","solution","software","domain","blueprint","preference"].map(k=>[k,intel])),{
 project:"name slug description objective requirements specifications status priority tags rules preferences owner favorite archived",
 task:"key parentTaskId milestoneId title description status priority labels cycle dueDate estimateHours repoBranch commitSha prNumber acceptanceCriteria dependencyIds blockerReason relatedKnowledgeIds relatedRuleIds relatedSkillIds relatedDecisionIds humanOwner assignedAssistantId completedAt",
 document:"scope parentId title slug content tags backlinks confidence verification supersedesId supersededById currentVersion source",
 milestone:"title description status order dueDate",graph_node:"entityType entityRefId label summary",graph_edge:"sourceId targetId relationType weight",
 checkpoint:"label summary status completedTaskIds remainingTaskIds commitSha branch verificationPassed createdBy",
 handoff:"sourceAssistant targetAssistant taskId completedActions currentState verificationResults unresolvedIssues knownRisks nextSteps knowledgeRefs checkpointId modifiedFiles repoRefs commitIds uncommittedRefs",
 artifact:"name kind location pathOrUrl checksum sizeBytes mimeType branch commitSha prNumber recordedBy",
 database:"name description",
 project_link:"sourceProjectId targetProjectId fromProjectId toProjectId relationType type label title summary description status",
 relationship:"sourceId targetId sourceType targetType relationType type label title summary description weight",
 action:"name title label summary description status kind type targetEntityId targetEntityType taskId result outcome completedAt"
});
export const KINDS=[...Object.keys(FIELDS),...NATIVE_KINDS];
const privateValue=/^(private|local([_-]only)?|personal|agent|internal[_ -]?only|owner[_ -]?only|agent[_ -]?private|protected|confidential|restricted|secret|dm|direct[_ -]?message)$/i;
const secret=/(?:-----BEGIN [^-\n]*PRIVATE KEY-----|\bBearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-[A-Za-z0-9]|AKIA[A-Z0-9]|xox[baprs]-|uinv_|uc(?:r|_code)?_|uagt_|urt_|eyJ[A-Za-z0-9._-]{12,}\.|AIza)[A-Za-z0-9_=-]{8,}|\b(?:pass(?:word|wd)|refresh[_ -]?token|access[_ -]?token|api[_ -]?key|client[_ -]?secret|authorization|connection[_ -]?string)\s*["']?\s*[:=]\s*["']?[^\s,;]{3,}|\b(?:postgres(?:ql)?|mysql|https?):\/\/[^\s/@:]+:[^\s/@]+@)/i;
export interface Source {kind:string;id:string;project:string|null;version:number;deleted:boolean;payload:Record<string,unknown>}
export interface Entry {projectionVersion?:2;kind:string;id:string;project:string|null;version:number;op:"upsert"|"delete";data?:Record<string,unknown>}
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
type Scalar=string|number|boolean|null|string[];
const forbiddenKey=/(?:password|passwd|secret|credential|token|keymaterial|authorization|api[_ -]?key|private[_ -]?key|connection[_ -]?string|session[_ -]?cookie)/i;
const localPath=/^(?:[a-z]:[\\/]|file:\/\/|\\\\|\/(?:home|Users|root|tmp|var|etc|opt|mnt|media|run|srv|dev|proc|sys|usr|bin|sbin|boot)(?:\/|$)|~[\\/])/i;
function isObject(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==="object"&&!Array.isArray(v);}
function isScalar(v:unknown):v is Scalar{return typeof v==="string"||typeof v==="boolean"||typeof v==="number"&&Number.isFinite(v)||v===null||(Array.isArray(v)&&v.every(x=>typeof x==="string"));}
function validPathRef(v:string){return !localPath.test(v)&&(v.startsWith("/api/workspace/artifacts/")&&/^\/api\/workspace\/artifacts\/[A-Za-z0-9_-]+\/download$/.test(v)||!v.startsWith("/"))&&!/[?#]/.test(v)&&!v.split(/[\\/]/).includes("..");}
function safeRef(value:unknown){
  if(typeof value!=="string"||!validPathRef(value)||secret.test(value))return undefined;
  if(/^[a-z][a-z0-9+.-]*:/.test(value)){
    try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash)return undefined;}catch{return undefined;}
  }
  return value;
}
function asTyped(p:Record<string,unknown>,fields:string){const result:Record<string,unknown>={};for(const key of fields.split(" ")){const val=p[key];if(isScalar(val))result[key]=val;}return result;}
function typedList(value:unknown,fields:string,required:string[],transform?:(entry:Record<string,unknown>,raw:Record<string,unknown>)=>boolean){
  if(!Array.isArray(value))return undefined;
  const list:Record<string,unknown>[]=[];
  for(const entry of value){
    if(!isObject(entry)||markedPrivate(entry))continue;
    const projected=asTyped(entry,fields);
    if(required.some(k=>typeof projected[k]!=="string"||!projected[k]))continue;
    if(transform&&!transform(projected,entry)||secret.test(stable(projected)))continue;
    list.push(projected);
  }
  return list;
}
function explicitlyShared(p:Record<string,unknown>){return p.shared===true||p.visibility==="shared"||p.scope==="global"||p.scope==="project";}
function safeVersions(value:unknown,p:Record<string,unknown>){
  if(!Array.isArray(value))return undefined;
  const seen=new Set<number>(),out:Record<string,unknown>[]=[];
  for(const v of value){
    if(!isObject(v)||markedPrivate(v)||!Number.isSafeInteger(v.version)||Number(v.version)<1||seen.has(Number(v.version))||
      typeof v.checksum!=="string"||typeof v.summary!=="string"||typeof v.updatedAt!=="string"||typeof v.updatedBy!=="string")continue;
    // Keep eligible revision bodies only when explicitly shared. Never guess historical visibility.
    // The current revision body is represented by top-level content; do not duplicate large notes.
    const current=v.version===p.currentVersion;
    if(current){
      if(typeof p.content!=="string"||v.checksum!==sha(p.content)||(v.content!==undefined&&v.content!==p.content))continue;
      const r=asTyped(v,"version checksum summary updatedAt updatedBy");
      if(!secret.test(stable(r)))out.push(r);
    }else if(explicitlyShared(v)&&typeof v.content==="string"&&v.checksum===sha(v.content)){
      const r={...asTyped(v,"version checksum summary updatedAt updatedBy content"),shared:true};
      if(!secret.test(stable(r)))out.push(r);
    }
    seen.add(Number(v.version));
  }
  return out;
}
export type ShareReason="eligible"|"excluded_kind"|"deleted"|"private"|"unscoped_memory"|"secret"|"native_projection";
export function share(row:Source):{record?:Entry;withheld:boolean;reason:ShareReason}{
  if(!KINDS.includes(row.kind))return {withheld:false,reason:"excluded_kind"};
  if(row.deleted)return {withheld:false,reason:"deleted"};
  const p=row.payload??{};
  if(markedPrivate(p))return {withheld:true,reason:"private"};
  if(row.kind==="memory"&&!row.project&&p.scope!=="global")return {withheld:true,reason:"unscoped_memory"};
  if(NATIVE_KINDS.includes(row.kind)){
    const data=projectNative(row.kind,p);
    if(!data||data.id!==row.id||(Object.hasOwn(data,"project_id")&&data.project_id!==row.project))return {withheld:true,reason:"native_projection"};
    const record:Entry={projectionVersion:2,kind:row.kind,id:row.id,project:row.project,version:row.version,op:"upsert",data};
    return secret.test(stable(record))?{withheld:true,reason:"secret"}:{record,withheld:false,reason:"eligible"};
  }
  const data=asTyped(p,FIELDS[row.kind]!+" createdAt updatedAt");
  // Typed references are not permissions, file bytes, absolute local paths or credential-bearing URLs.
  for(const key of ["source","provenance","pathOrUrl"]){if(typeof data[key]==="string"&&(/(?:[/\\]|:)/.test(data[key] as string))){const value=safeRef(data[key]);if(value===undefined)delete data[key];}}
  for(const key of ["modifiedFiles","repoRefs","uncommittedRefs"]){if(Array.isArray(data[key]))data[key]=(data[key] as string[]).map(safeRef).filter(x=>x!==undefined);}
  const assign=(key:string,value:unknown)=>{if(value!==undefined)data[key]=value;};
  if(row.kind==="project"){
    assign("repoRefs",typedList(p.repoRefs,"url provider defaultBranch activeBranch lastCommitSha",["url","provider"],r=>r.provider!=="local"&&safeRef(r.url)!==undefined));
  }
  if(row.kind==="task"){
    // Do not guess whether older conversation or detailed audit history was shared.
    const requireShared=(r:Record<string,unknown>,raw:Record<string,unknown>)=>{
      if(!explicitlyShared(raw))return false;
      r.shared=true;return true;
    };
    assign("comments",typedList(p.comments,"id authorId authorName body createdAt",["id","authorId","body","createdAt"],requireShared));
    assign("history",typedList(p.history,"at actorId actorName action detail",["at","actorId","action"],requireShared));
    // Evidence supports reproducibility without shell command text or active claims/capabilities.
    assign("evidence",typedList(p.evidence,"id summary passed recordedBy recordedAt artifactIds",["id","summary","recordedAt"]));
  }
  if(row.kind==="document")assign("versions",safeVersions(p.versions,p));
  if(row.kind==="database"){
    const properties=typedList(p.properties,"id name type options relationDbId rollupRelationPropertyId rollupTargetPropertyId rollupAggregation formulaExpression",["id","name","type"],r=>!forbiddenKey.test(String(r.name))&&!forbiddenKey.test(String(r.id)));
    assign("properties",properties);
    assign("views",typedList(p.views,"id name type groupByPropertyId sortByPropertyId sortDirection filterText",["id","name","type"]));
    const allowed=new Set((properties??[]).map(x=>x.id));
    if(Array.isArray(p.records)){
      assign("records",typedList(p.records,"id createdAt updatedAt",["id"],(r,raw)=>{
        if(!isObject(raw.values))return false;
        const cellNames=Object.fromEntries((properties??[]).map(prop=>[String(prop.name),(raw.values as Record<string,unknown>)[String(prop.id)]]));
        if(markedPrivate(cellNames)||markedPrivate(raw.values))return false;
        const values=Object.fromEntries(Object.entries(raw.values).filter(([k,v])=>allowed.has(k)&&!forbiddenKey.test(k)&&isScalar(v)&&!(typeof v==="string"&&localPath.test(v))&&!(Array.isArray(v)&&v.some(x=>localPath.test(x)))));
        r.values=values;return true;
      }));
    }
  }
  const record:Entry={projectionVersion:2,kind:row.kind,id:row.id,project:row.project,version:row.version,op:"upsert",data};
  return secret.test(stable(record))?{withheld:true,reason:"secret"}:{record,withheld:false,reason:"eligible"};
}
export interface Segment {format:typeof FORMAT;workspace:"ws_default";archiveId:string;index:number;previous:string|null;kind:"snapshot"|"seal"|"delta";seq:number;records:Entry[]}
export function name(index:number){if(!Number.isSafeInteger(index)||index<1||index>999999999999)throw Error("Archive index outside supported range.");return "segment-"+String(index).padStart(12,"0")+".json";}
