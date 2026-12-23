import {pgQuery,pgWorkspaceTransaction,getPgPool} from "@/lib/storage/pg";
import {pgCommitEntityTx} from "@/lib/storage/pg-sync-repo";
import {normalizeIncomingEntity} from "@/lib/storage/entity-codec";
import {KINDS,share,type Entry} from "./contract";

// This operator-only module is never imported by a network route. Input must have
// been verified by the offline reader. Only empty local staging databases qualify.
export function assertStagingDatabase(){
  const target=new URL(process.env.DATABASE_URL??"");
  if(!["localhost","127.0.0.1","[::1]"].includes(target.hostname)||!/^\/unrift_archive_restore_[a-z0-9_]+$/.test(target.pathname)||target.search)throw Error("Restore requires a dedicated local unrift_archive_restore_* database.");
}
export async function restoreIntoEmptyStaging(archive:{format:string;workspace:string;records:Entry[]}){
  assertStagingDatabase();
  if(archive.format!=="unrift.shared-knowledge.recovery.v1"||archive.workspace!=="ws_default")throw Error("Invalid recovery format.");
  // Migrations initialize a new empty canonical workspace; never merge or overwrite another workspace.
  if((await getPgPool().query("SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%') AS used")).rows[0].used)throw Error("Staging database already contains tables; nothing overwritten.");
  const now=new Date().toISOString();await pgQuery("SELECT 1");
  await pgWorkspaceTransaction(async tx=>{
    await tx.query("LOCK TABLE workspace_entities,connections,desktop_devices,sync_changes IN SHARE ROW EXCLUSIVE MODE");
    const count=await tx.query("SELECT EXISTS(SELECT 1 FROM workspace_entities WHERE NOT(entity_type='channel' AND entity_id='chn_general' AND content_hash='seed_chn_general_v1') UNION ALL SELECT 1 FROM connections UNION ALL SELECT 1 FROM desktop_devices UNION ALL SELECT 1 FROM sync_changes WHERE NOT(entity_type='channel' AND entity_id='chn_general' AND version=1)) AS used");
    if(count.rows[0].used)throw Error("Staging database already contains workspace data; nothing overwritten.");
    for(const entry of archive.records){
      if(entry.op!=="upsert" || !KINDS.includes(entry.kind))throw Error("Invalid recovered entity.");
      const row={...entry,deleted:false,payload:entry.data??{}};
      if(!share(row).record)throw Error("Protected record cannot be restored.");
      const normalized=normalizeIncomingEntity(entry.kind,entry.id,{...entry.data,version:entry.version,projectId:entry.project},now);
      await pgCommitEntityTx(tx,{workspaceId:"ws_default",entityType:entry.kind,entityId:entry.id,projectId:entry.project,op:"upsert",version:entry.version,payload:normalized.payload,deviceId:"verified-archive-restore"});
    }
  });
  return {restored:archive.records.length};
}
