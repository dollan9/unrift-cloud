import {HiDriveApiError} from "@/lib/hidrive/errors";
import {randomUUID} from "node:crypto";
import {pgQuery,pgTransaction} from "@/lib/storage/pg";
import {FORMAT,KINDS,MAX_BYTES,sha,share,stable,name,type Segment,type Entry,type Source} from "./contract";
import {archiveClient,hiDriveTarget,lockGrant,unlockGrant,locate,type WriteTarget} from "./provider";
import type {StoredHiDriveTokens} from "@/lib/hidrive/token-store";
const WS="ws_default";
export async function archiveStatus(){
  const q=await pgQuery("SELECT (SELECT sync_seq FROM workspaces WHERE id=$1) AS cloud_head,EXISTS(SELECT 1 FROM knowledge_archive_rescan WHERE workspace_id=$1) AS rescan,enabled,baseline_queued,baseline_index,verified_records,cursor_seq::text,queued_index::text,verified_index::text,verified_hash,verified_at,last_error,withheld_count::text,remote_dir FROM knowledge_archive_state WHERE workspace_id=$1",[WS]);
  const s=q.rows[0];return s?{scope:"Shared canonical knowledge only",cloudHead:Number(s.cloud_head),caughtUp:!s.rescan&&s.baseline_index!==null&&Number(s.queued_index)===Number(s.verified_index)&&Number(s.cursor_seq)>=Number(s.cloud_head),enabled:s.enabled,baselineVerified:s.baseline_index!==null&&Number(s.verified_index)>=Number(s.baseline_index),verifiedRecords:Number(s.verified_records),baselineQueued:s.baseline_queued,cursor:Number(s.cursor_seq),queued:Number(s.queued_index),verified:Number(s.verified_index),verifiedHash:s.verified_hash,verifiedAt:s.verified_at,withheld:Number(s.withheld_count),lastError:s.last_error,folder:s.remote_dir}:{enabled:false,verified:0,queued:0};
}
export async function disableArchive(){
  await pgQuery("UPDATE knowledge_archive_state SET grant_epoch=grant_epoch+1,enabled=false, encrypted_grant=NULL, lease_id=NULL, lease_until=NULL WHERE workspace_id=$1",[WS]);
}
export async function enableArchive(grant:StoredHiDriveTokens,opts:{fetchImpl?:typeof fetch;baseUrl?:string}={}){
  if(!grant.refreshToken)throw Error("Reconnect HiDrive with a background-capable grant.");
  let current=grant;
  const client=archiveClient(grant,async t=>{current=t;},opts);
  const target=await locate(client,grant);
  // Serialize initialization; bind to one verified provider home. An existing foreign
  // namespace must fail closed instead of being adopted or overwritten.
  const reservation=await pgTransaction(async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(88219501)");
    const prev=(await tx.query("SELECT archive_id,account_ref,remote_dir FROM knowledge_archive_state WHERE workspace_id=$1 FOR UPDATE",[WS])).rows[0];
    if(prev&&(prev.account_ref!==target.account||prev.remote_dir!==target.dir))throw Error("Archive is already bound to another HiDrive destination.");
    return (await tx.query("INSERT INTO knowledge_archive_state(workspace_id,archive_id,account_ref,remote_dir) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id) DO UPDATE SET grant_epoch=knowledge_archive_state.grant_epoch+1 RETURNING archive_id,grant_epoch",[WS,prev?.archive_id??randomUUID(),target.account,target.dir])).rows[0];
  });
  // An ambiguous provider timeout must retry the exact reserved identity, never clobber a foreign namespace.
  await hiDriveTarget(client,target.dir).putVerified("archive-identity.json",stable({format:FORMAT,workspace:WS,archiveId:reservation.archive_id,account:target.account}));
  if(!(await pgQuery("UPDATE knowledge_archive_state SET enabled=true,encrypted_grant=$2,last_error=NULL WHERE workspace_id=$1 AND grant_epoch=$3",[WS,lockGrant(current),reservation.grant_epoch])).rowCount)throw Error("Archive settings changed. Retry from Settings.");

}
async function plan(lease:string){
  return pgTransaction(async tx=>{
    // Keep all queries in this planning pass at one consistent snapshot, without locking project writers.
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    const s=(await tx.query("SELECT * FROM knowledge_archive_state WHERE workspace_id=$1 AND enabled AND lease_id=$2 FOR UPDATE",[WS,lease])).rows[0];
    if(!s || Number(s.queued_index)!==Number(s.verified_index))return;
    let index=Number(s.queued_index), prev=s.queued_hash as string|null,seq=Number(s.cursor_seq),held=0;
    const baseline=!s.baseline_queued;
    let records:Entry[]=[],bytes=0;
    async function flush(kind:Segment["kind"]){
      if(!records.length && kind!=="seal")return;
      const body=stable({format:FORMAT,workspace:WS,archiveId:s.archive_id,index:++index,previous:prev,kind,seq,records});
      if(Buffer.byteLength(body)>MAX_BYTES)throw Error("A shared record exceeds the archive transport limit; no records acknowledged.");
      prev=sha(body);await tx.query("INSERT INTO knowledge_archive_outbox(workspace_id,idx,digest,body,record_count) VALUES($1,$2,$3,$4,$5)",[WS,index,prev,body,records.length]);records=[];bytes=0;
    }
    async function add(record:Entry){
      const size=Buffer.byteLength(stable(record));
      if(records.length && (records.length>=100 || bytes+size>512*1024))await flush(baseline?"snapshot":"delta");
      records.push(record);bytes+=size;
    }
    async function apply(r:Source){
      if(!KINDS.includes(r.kind))return;
      const old=(await tx.query("SELECT version,digest FROM knowledge_archive_members WHERE workspace_id=$1 AND kind=$2 AND entity_id=$3",[WS,r.kind,r.id])).rows[0];
      if(old && r.version<old.version)return;
      const projected=share(r);
      if(r.kind!=="project" && r.project){
        const parent=(await tx.query("SELECT entity_type AS kind,entity_id AS id,project_id AS project,version,deleted,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE workspace_id=$1 AND entity_type='project' AND entity_id=$2",[WS,r.project])).rows[0];
        if(!parent||!share(parent as Source).record){projected.record=undefined;projected.withheld=true;}
      }
      if(projected.withheld)held++;
      if(!projected.record){
        if(!old)return;
        await add({kind:r.kind,id:r.id,project:r.project,version:r.version,op:"delete"});
        await tx.query("DELETE FROM knowledge_archive_members WHERE workspace_id=$1 AND kind=$2 AND entity_id=$3",[WS,r.kind,r.id]);
        if(r.kind==="project"){
          await tx.query("DELETE FROM knowledge_archive_rescan WHERE workspace_id=$1 AND project_id=$2",[WS,r.id]);
          const children=(await tx.query("DELETE FROM knowledge_archive_members WHERE workspace_id=$1 AND project_id=$2 AND kind<>'project' RETURNING kind,entity_id,version",[WS,r.id])).rows;
          for(const c of children)await add({kind:c.kind,id:c.entity_id,version:c.version,project:r.id,op:"delete"});
        }
        return;
      }
      const digest=sha(stable(projected.record));if(old?.digest===digest)return;
      await add(projected.record);
      if(!baseline && r.kind==="project"&&!old)await tx.query("INSERT INTO knowledge_archive_rescan(workspace_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[WS,r.id]);
      await tx.query("INSERT INTO knowledge_archive_members(workspace_id,kind,entity_id,project_id,version,digest) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,kind,entity_id) DO UPDATE SET project_id=excluded.project_id,version=excluded.version,digest=excluded.digest",[WS,r.kind,r.id,r.project,r.version,digest]);
    }
    const order=["project",...KINDS.filter(x=>x!=="project")];
    let position=s.baseline_kind,after=s.baseline_after as string,done=!baseline;
    const canonical="SELECT entity_type AS kind,entity_id AS id,project_id AS project,version,deleted,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities";
    if(baseline){
      seq=s.baseline_start===null?Number((await tx.query("SELECT sync_seq FROM workspaces WHERE id=$1",[WS])).rows[0]!.sync_seq):Number(s.baseline_start);
      // Persist bounded keyset scan progress. Concurrent entity changes after baseline_start are reconciled on the delta feed.
      let remaining=64;
      while(position<order.length && remaining>0){
        const pageLimit=order[position]==="document"?1:Math.min(remaining,8);
        const q=await tx.query(canonical+" WHERE workspace_id=$1 AND entity_type=$2 AND entity_id>$3 AND NOT deleted ORDER BY entity_id LIMIT $4",[WS,order[position],after,pageLimit]);
        for(const r of q.rows){await apply(r as Source);after=r.id;}
        if(q.rows.length<pageLimit){position++;after="";}remaining-=q.rows.length;
        if(q.rows.some(r=>typeof r.payload?.content==="string"&&r.payload.content.length>1024*1024))break;
      }
      done=position===order.length;
      await flush("snapshot");if(done)await flush("seal");
    }else{
      // Coalesce rapid revisions to the current canonical value. Never export old private or deleted payloads just because a worker was offline.
      const positions=await tx.query("SELECT seq,entity_type AS kind,entity_id AS id,project_id AS project,version FROM sync_changes WHERE workspace_id=$1 AND seq>$2 ORDER BY seq LIMIT 100",[WS,seq]);
      for(const pos of positions.rows){
        seq=Number(pos.seq);if(!KINDS.includes(pos.kind))continue;
        const row=(await tx.query(canonical+" WHERE workspace_id=$1 AND entity_type=$2 AND entity_id=$3",[WS,pos.kind,pos.id])).rows[0];
        await apply((row??{...pos,deleted:true,payload:{}}) as Source);
        if(typeof row?.payload?.content==="string"&&row.payload.content.length>1024*1024)break;
      }
      // Project visibility becoming shared again must also reinstate its still-shared, unchanged children.
      const rescan=(await tx.query("SELECT project_id,after_kind,after_id FROM knowledge_archive_rescan WHERE workspace_id=$1 ORDER BY project_id LIMIT 1",[WS])).rows[0];
      if(rescan){
        const children=await tx.query(canonical+" WHERE workspace_id=$1 AND project_id=$2 AND entity_type=ANY($3::text[]) AND NOT deleted AND (entity_type,entity_id)>($4,$5) ORDER BY entity_type,entity_id LIMIT 8",[WS,rescan.project_id,KINDS.filter(k=>k!=="project"),rescan.after_kind,rescan.after_id]);
        for(const child of children.rows)await apply(child as Source);
        if(children.rows.length<8)await tx.query("DELETE FROM knowledge_archive_rescan WHERE workspace_id=$1 AND project_id=$2",[WS,rescan.project_id]);
        else{const last=children.rows.at(-1)!;await tx.query("UPDATE knowledge_archive_rescan SET after_kind=$3,after_id=$4 WHERE workspace_id=$1 AND project_id=$2",[WS,rescan.project_id,last.kind,last.id]);}
      }
      await flush("delta");
    }
    await tx.query("UPDATE knowledge_archive_state SET baseline_kind=$6,baseline_after=$7,baseline_start=COALESCE(baseline_start,$4),baseline_index=CASE WHEN $8 THEN COALESCE(baseline_index,$2) ELSE NULL END,baseline_queued=$8,queued_index=$2,queued_hash=$3,cursor_seq=$4,withheld_count=withheld_count+$5 WHERE workspace_id=$1",[WS,index,prev,seq,held,position,after,done]);
  });
}
/** Re-check queued upserts in one DB query before sending them. A paused queue must not leak subsequently private items. */
async function unsafeQueued(body:string){
  const entries=(JSON.parse(body) as Segment).records.filter(r=>r.op==="upsert");
  if(!entries.length)return new Set<string>();
  const q=await pgQuery(`SELECT k.kind,k.id,e.project_id AS project,e.version,e.deleted,COALESCE(e.payload_exact,e.payload::json) AS payload,
    p.entity_id AS parent_id,p.project_id AS parent_project,p.version AS parent_version,p.deleted AS parent_deleted,COALESCE(p.payload_exact,p.payload::json) AS parent_payload
    FROM jsonb_to_recordset($2::jsonb) AS k(kind text,id text)
    LEFT JOIN workspace_entities e ON e.workspace_id=$1 AND e.entity_type=k.kind AND e.entity_id=k.id
    LEFT JOIN workspace_entities p ON k.kind<>'project' AND p.workspace_id=$1 AND p.entity_type='project' AND p.entity_id=e.project_id`,[WS,JSON.stringify(entries.map(({kind,id})=>({kind,id})))]);
  const bad=new Set<string>();
  for(const r of q.rows){
    if(!r.payload||!share(r as Source).record || (r.kind!=="project"&&r.project&&(!r.parent_id||!share({kind:"project",id:r.parent_id,project:r.parent_project,version:r.parent_version,deleted:r.parent_deleted,payload:r.parent_payload}).record)))bad.add(JSON.stringify([r.kind,r.id]));
  }
  return bad;
}
async function rechainWithout(lease:string,index:number,bad:Set<string>){
  await pgTransaction(async tx=>{
    const state=(await tx.query("SELECT verified_index,verified_hash FROM knowledge_archive_state WHERE workspace_id=$1 AND lease_id=$2 AND enabled FOR UPDATE",[WS,lease])).rows[0];
    if(!state||Number(state.verified_index)+1!==index)throw Error("Archive lease changed.");
    let prev=state.verified_hash;
    const queue=await tx.query("SELECT idx,body FROM knowledge_archive_outbox WHERE workspace_id=$1 AND idx>=$2 ORDER BY idx",[WS,index]);
    for(const obj of queue.rows){
      const segment=JSON.parse(obj.body) as Segment;segment.previous=prev;
      segment.records=segment.records.filter(r=>r.op==="delete"||!bad.has(JSON.stringify([r.kind,r.id])));
      const body=stable(segment);prev=sha(body);
      await tx.query("UPDATE knowledge_archive_outbox SET body=$3,digest=$4,record_count=$5 WHERE workspace_id=$1 AND idx=$2 AND verified_at IS NULL",[WS,obj.idx,body,prev,segment.records.length]);
    }
    await tx.query("UPDATE knowledge_archive_state SET queued_hash=$2,withheld_count=withheld_count+$3 WHERE workspace_id=$1",[WS,prev,bad.size]);
  });
}
export async function runArchive(options:{target?:WriteTarget;maxSegments?:number}={}){
  const lease=randomUUID();
  const got=(await pgQuery("UPDATE knowledge_archive_state SET lease_id=$2,lease_until=now()+interval '90 seconds' WHERE workspace_id=$1 AND enabled AND encrypted_grant IS NOT NULL AND (lease_until IS NULL OR lease_until<now()) RETURNING encrypted_grant,remote_dir,archive_id,account_ref,grant_epoch",[WS,lease])).rows[0];
  if(!got)return {...await archiveStatus(),busyOrDisabled:true};
  try{
    await plan(lease);
    const target=options.target??hiDriveTarget(archiveClient(unlockGrant(got.encrypted_grant),async t=>{
      if(!(await pgQuery("UPDATE knowledge_archive_state SET encrypted_grant=$3 WHERE workspace_id=$1 AND lease_id=$2 AND enabled AND grant_epoch=$4",[WS,lease,lockGrant(t),got.grant_epoch])).rowCount)throw Error("Archive worker lease lost.");
    }),got.remote_dir);
    const start=Date.now();
    for(let i=0;i<Math.min(12,options.maxSegments??6)&&Date.now()-start<30000;i++){
      const task=(await pgQuery("SELECT o.idx,o.body,o.digest,o.record_count FROM knowledge_archive_state s JOIN knowledge_archive_outbox o ON o.workspace_id=s.workspace_id AND o.idx=s.verified_index+1 WHERE s.workspace_id=$1 AND s.enabled AND s.lease_id=$2 AND s.lease_until>now()",[WS,lease])).rows[0];
      if(!task)break;
      if(i===0)await target.verifyExisting("archive-identity.json",stable({format:FORMAT,workspace:WS,archiveId:got.archive_id,account:got.account_ref}));
      if(sha(task.body)!==task.digest)throw Error("Invalid queued digest.");
      const bad=await unsafeQueued(task.body),file=name(Number(task.idx));
      if(bad.size){
        // A previous attempt may already have written the old immutable bytes. Verify those read-only; never re-upload them.
        try{await target.verifyExisting(file,task.body);}catch(e){
          if(!(e instanceof HiDriveApiError)||e.status!==404)throw e;
          await rechainWithout(lease,Number(task.idx),bad);continue;
        }
      }else if(await target.putVerified(file,task.body)!==task.digest)throw Error("Archive integrity verification failed.");
      const receipt=stable({format:FORMAT,index:Number(task.idx),digest:task.digest});
      if(await target.putVerified(name(Number(task.idx)).replace("segment-","receipt-"),receipt)!==sha(receipt))throw Error("Archive receipt readback mismatch.");
      await pgTransaction(async tx=>{
        const q=await tx.query("UPDATE knowledge_archive_state SET verified_records=verified_records+$5,verified_index=$3,verified_hash=$4,verified_at=now(),last_error=NULL,lease_until=now()+interval '90 seconds' WHERE workspace_id=$1 AND lease_id=$2 AND enabled AND verified_index=$3::bigint-1",[WS,lease,task.idx,task.digest,task.record_count]);if(!q.rowCount)throw Error("Archive receipt lost lease.");
        await tx.query("UPDATE knowledge_archive_outbox SET verified_at=now(),body='' WHERE workspace_id=$1 AND idx=$2",[WS,task.idx]);
      });
    }
  }catch(e){await pgQuery("UPDATE knowledge_archive_state SET last_error='Archive not verified; retained locally for retry.' WHERE workspace_id=$1 AND lease_id=$2",[WS,lease]);throw e;}
  finally{await pgQuery("UPDATE knowledge_archive_state SET lease_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND lease_id=$2",[WS,lease]);}
  return archiveStatus();
}
