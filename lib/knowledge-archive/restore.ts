import {pgQuery,pgWorkspaceTransaction,getPgPool} from "@/lib/storage/pg";
import {pgCommitEntityTx} from "@/lib/storage/pg-sync-repo";
import {normalizeIncomingEntity} from "@/lib/storage/entity-codec";
import {KINDS,share,sha,stable,type Entry} from "./contract";
import nativeKinds from "@/lib/storage/native-recovery-kinds.json";

// This operator-only module is never imported by a network route. Input must have
// been verified by the offline reader. Only empty local staging databases qualify.
export function assertStagingDatabase(){
  const target=new URL(process.env.DATABASE_URL??"");
  if(!["localhost","127.0.0.1","[::1]"].includes(target.hostname)||!/^\/unrift_archive_restore_[a-z0-9_]+$/.test(target.pathname)||target.search)throw Error("Restore requires a dedicated local unrift_archive_restore_* database.");
}

const v1Kinds=new Set("project task document milestone graph_node graph_edge checkpoint handoff memory skill rule lesson decision mistake solution software domain blueprint preference".split(" "));

/** Revalidate the allowlisted payload before using the canonical store. V2 is
 * already the canonical recovery projection: renormalization is lossy for
 * nested properties/records/doc revisions and can invent historic revisions. */
function prepare(record:Entry, now:string) {
  const projection:unknown=Reflect.get(record,"projectionVersion");
  if((projection!==undefined&&projection!==1&&projection!==2)||record.op!=="upsert"||
      !KINDS.includes(record.kind)||(projection!==2&&!v1Kinds.has(record.kind))||
      typeof record.id!=="string"||!record.id||!(record.project===null||typeof record.project==="string")||
      !Number.isSafeInteger(record.version)||record.version<1||!record.data||
      typeof record.data!=="object"||Array.isArray(record.data))throw Error("Invalid recovered entity.");
  const data=record.data;
  const native=Object.hasOwn(nativeKinds,record.kind)?nativeKinds[record.kind as keyof typeof nativeKinds]:undefined;
  if((Object.hasOwn(data,"id")&&data.id!==record.id)||
    (Object.hasOwn(data,"projectId")&&data.projectId!==record.project)||
    (Object.hasOwn(data,"project_id")&&data.project_id!==record.project)||
    (Object.hasOwn(data,"version")&&data.version!==record.version))
    throw Error("Recovered payload identity disagrees with archive envelope.");
  const projected=share({...record,deleted:false,payload:data}).record;
  if(native&&Object.hasOwn(data,native.key)&&String(data[native.key])!==record.id)throw Error("Recovered native identity disagrees with archive envelope.");
  if(!projected?.data)throw Error("Protected record cannot be restored.");
  const clean=projected.data;
  // V2 must round-trip exactly or fail rather than silently dropping fields from
  // a record purportedly written by this recovery contract.
  if(projection===2&&stable(clean)!==stable(data))throw Error("Recovery payload does not match the permitted projection.");
  if(projection!==2){
    // Historical files used the narrower flat projection; normalization restores
    // canonical defaults and only approved fields. Never replay arbitrary extras.
    return normalizeIncomingEntity(record.kind,record.id,{...clean,version:record.version,projectId:record.project},now).payload;
  }
  if(native)return {...clean,id:record.id,projectId:record.project,version:record.version};
  // Supply required canonical defaults, then preserve every approved field
  // verbatim. Defaults are not evidence of historical activity or permissions.
  const defaults=normalizeIncomingEntity(record.kind,record.id,{...clean,version:record.version,projectId:record.project},now).payload;
  const payload:Record<string,unknown>={...defaults,...clean,id:record.id,projectId:record.project,version:record.version};
  if(record.kind==="task")payload.claim=null;
  if(record.kind==="document"){
    payload.versions=Array.isArray(clean.versions)?clean.versions.map(v=>{
      if(v.version===clean.currentVersion&&v.content===undefined&&typeof clean.content==="string"&&v.checksum===sha(clean.content))
        return {...v,content:clean.content};
      return v;
    }):[];
  }
  return payload;
}

export async function restoreIntoEmptyStaging(archive:{format:string;workspace:string;records:Entry[];generationComplete?:number}){
  assertStagingDatabase();
  if(archive.format!=="unrift.shared-knowledge.recovery.v1"||archive.workspace!=="ws_default"||!Array.isArray(archive.records)||
     (archive.generationComplete!==undefined&&(archive.generationComplete!==2||archive.records.some(r=>r.projectionVersion!==2))))throw Error("Invalid recovery format.");
  // Validate all entries before creating tables. No merge or overwrite another workspace.
  const now=new Date().toISOString(), seen=new Set<string>();
  const records=archive.records.map(record=>{
    const payload=prepare(record,now), key=JSON.stringify([record.kind,record.id]);
    if(seen.has(key))throw Error("Duplicate recovered entity.");
    seen.add(key);
    return {entry:record,payload};
  });
  const kindByTable=new Map<string,string>([["projects","project"],...Object.values(nativeKinds).map(x=>[x.table,x.kind] as [string,string])]);
  for(const {entry,payload} of records){
    if(entry.kind!=="project"&&entry.project!==null&&!seen.has(JSON.stringify(["project",entry.project])))
      throw Error("Recovered entity has no shared parent project.");
    if(Object.hasOwn(nativeKinds,entry.kind)){
      const schema=nativeKinds[entry.kind as keyof typeof nativeKinds];
      for(const relation of schema.parents){
        const id=payload[relation.column];
        if(id===null||id===undefined||id==="")continue;
        const kind=kindByTable.get(relation.table);
        if(!kind||typeof id!=="string"||!seen.has(JSON.stringify([kind,id])))throw Error("Recovered native entity has no approved parent.");
      }
    }
  }
  if((await getPgPool().query("SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%') AS used")).rows[0].used)throw Error("Staging database already contains tables; nothing overwritten.");
  await pgQuery("SELECT 1");
  await pgWorkspaceTransaction(async tx=>{
    await tx.query("LOCK TABLE workspace_entities,connections,desktop_devices,sync_changes IN SHARE ROW EXCLUSIVE MODE");
    const count=await tx.query("SELECT EXISTS(SELECT 1 FROM workspace_entities WHERE NOT(entity_type='channel' AND entity_id='chn_general' AND content_hash='seed_chn_general_v1') UNION ALL SELECT 1 FROM connections UNION ALL SELECT 1 FROM desktop_devices UNION ALL SELECT 1 FROM sync_changes WHERE NOT(entity_type='channel' AND entity_id='chn_general' AND version=1)) AS used");
    if(count.rows[0].used)throw Error("Staging database already contains workspace data; nothing overwritten.");
    for(const {entry,payload} of records){
      await pgCommitEntityTx(tx,{workspaceId:"ws_default",entityType:entry.kind,entityId:entry.id,projectId:entry.project,op:"upsert",version:entry.version,payload,deviceId:"verified-archive-restore"});
    }
  });
  return {restored:records.length};
}
