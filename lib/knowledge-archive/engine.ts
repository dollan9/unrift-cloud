import * as legacy from "./legacy-projection";
import {NATIVE_SCHEMA,nativeSchema} from "@/lib/storage/native-recovery";
import {affectedNativeChildren,nativeAncestorsEligible} from "./native-ancestors";
import type {PoolClient} from "pg";
import {HiDriveApiError} from "@/lib/hidrive/errors";
import {randomUUID} from "node:crypto";
import {pgQuery,pgTransaction} from "@/lib/storage/pg";
import {FORMAT,KINDS,MAX_BYTES,sha,share,stable,name,type Segment,type Entry,type Source} from "./contract";
import {archiveClient,hiDriveTarget,lockGrant,unlockGrant,locate,type WriteTarget} from "./provider";
import type {StoredHiDriveTokens} from "@/lib/hidrive/token-store";
const WS="ws_default";
export async function archiveStatus(){
  const q=await pgQuery("SELECT (SELECT sync_seq FROM workspaces WHERE id=$1) AS cloud_head,EXISTS(SELECT 1 FROM knowledge_archive_rescan WHERE workspace_id=$1) AS rescan,EXISTS(SELECT 1 FROM knowledge_archive_parent_queue WHERE workspace_id=$1) AS parents_pending,recovery_optin,recovery_seal,enabled,baseline_queued,baseline_index,verified_records,cursor_seq::text,queued_index::text,verified_index::text,verified_hash,verified_at,last_error,withheld_count::text,remote_dir FROM knowledge_archive_state WHERE workspace_id=$1",[WS]);
  const s=q.rows[0];return s?{scope:s.recovery_optin?"Eligible canonical workspace recovery":"Shared canonical knowledge only",recoveryVersion:s.recovery_optin?2:1,recoveryBackfillVerified:s.recovery_seal!=null&&Number(s.verified_index)>=Number(s.recovery_seal),cloudHead:Number(s.cloud_head),caughtUp:(!s.recovery_optin||s.recovery_seal!=null&&!s.parents_pending)&&!s.rescan&&s.baseline_index!==null&&Number(s.queued_index)===Number(s.verified_index)&&Number(s.cursor_seq)>=Number(s.cloud_head),enabled:s.enabled,baselineVerified:s.baseline_index!==null&&Number(s.verified_index)>=Number(s.baseline_index),verifiedRecords:Number(s.verified_records),baselineQueued:s.baseline_queued,cursor:Number(s.cursor_seq),queued:Number(s.queued_index),verified:Number(s.verified_index),verifiedHash:s.verified_hash,verifiedAt:s.verified_at,withheld:Number(s.withheld_count),lastError:s.last_error,folder:s.remote_dir}:{enabled:false,verified:0,queued:0};
}
// Owner-only route calls this after its same-origin/owner-session checks. An upgrade
// never creates a grant or changes its verified account/dedicated provider destination.
export async function approveWorkspaceRecovery(){
  const q=await pgQuery("UPDATE knowledge_archive_state SET recovery_optin=true WHERE workspace_id=$1 AND enabled AND encrypted_grant IS NOT NULL",[WS]);
  if(!q.rowCount)throw Error("Enable the account-bound HiDrive archive first.");
}
export async function disableArchive(){
  await pgQuery("UPDATE knowledge_archive_state SET grant_epoch=grant_epoch+1,enabled=false, encrypted_grant=NULL, lease_id=NULL, lease_until=NULL WHERE workspace_id=$1",[WS]);
}
export async function enableArchive(grant:StoredHiDriveTokens,opts:{fetchImpl?:typeof fetch;baseUrl?:string;fullRecovery?:boolean}={}){
  if(!grant.refreshToken)throw Error("Reconnect HiDrive with a background-capable grant.");
  let current=grant;
  const client=archiveClient(grant,async t=>{current=t;},opts);
  const target=await locate(client,grant);
  // Serialize initialization; bind to one verified provider home. An existing foreign
  // namespace must fail closed instead of being adopted or overwritten.
  const reservation=await pgTransaction(async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(88219501)");
    const prev=(await tx.query("SELECT archive_id,account_ref,remote_dir,recovery_optin FROM knowledge_archive_state WHERE workspace_id=$1 FOR UPDATE",[WS])).rows[0];
    if(prev?.recovery_optin&&!opts.fullRecovery)throw Error("Reconnect using the workspace recovery option.");
    if(prev&&(prev.account_ref!==target.account||prev.remote_dir!==target.dir))throw Error("Archive is already bound to another HiDrive destination.");
    return (await tx.query("INSERT INTO knowledge_archive_state(workspace_id,archive_id,account_ref,remote_dir) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id) DO UPDATE SET grant_epoch=knowledge_archive_state.grant_epoch+1 RETURNING archive_id,grant_epoch",[WS,prev?.archive_id??randomUUID(),target.account,target.dir])).rows[0];
  });
  // An ambiguous provider timeout must retry the exact reserved identity, never clobber a foreign namespace.
  await hiDriveTarget(client,target.dir).putVerified("archive-identity.json",stable({format:FORMAT,workspace:WS,archiveId:reservation.archive_id,account:target.account}));
  if(!(await pgQuery("UPDATE knowledge_archive_state SET enabled=true,encrypted_grant=$2,last_error=NULL WHERE workspace_id=$1 AND grant_epoch=$3",[WS,lockGrant(current),reservation.grant_epoch])).rowCount)throw Error("Archive settings changed. Retry from Settings.");

}
const WINDOW=8192, REAL_LIMIT=384, PAGE=48, READ_BYTES=4*1024*1024;
type Member={version:number;digest:string};
type Change={kind:string;id:string;project:string|null;version:number;digest:string};
const keyOf=(r:{kind:string;id:string})=>JSON.stringify([r.kind,r.id]);
async function readPrefix(tx:PoolClient,portion:Record<string,unknown>[]){
  const args=JSON.stringify(portion.map(({kind,id,project,version},n)=>({kind,id,project,version,n})));
  return tx.query(`WITH ids AS (
    SELECT * FROM jsonb_to_recordset($2::jsonb) k(kind text,id text,project text,version int,n int)
  ), sizes AS MATERIALIZED (
    SELECT k.n,COALESCE(CASE WHEN NOT e.deleted THEN octet_length(COALESCE(e.payload_exact::text,e.payload::text)) END,0) AS bytes
    FROM ids k LEFT JOIN workspace_entities e ON e.workspace_id=$1 AND e.entity_type=k.kind AND e.entity_id=k.id
  ), prefix AS (SELECT n,bytes,sum(bytes) OVER(ORDER BY n) AS total FROM sizes)
  SELECT k.kind,k.id,CASE WHEN e.entity_id IS NULL THEN k.project ELSE e.project_id END AS project,
    COALESCE(e.version,k.version) AS version,COALESCE(e.deleted,true) AS deleted,
    CASE WHEN NOT e.deleted THEN COALESCE(e.payload_exact,e.payload::json) ELSE '{}'::json END AS payload,b.bytes
  FROM prefix b JOIN ids k USING(n) LEFT JOIN workspace_entities e ON e.workspace_id=$1 AND e.entity_type=k.kind AND e.entity_id=k.id
  WHERE b.n=0 OR b.total<=$3 ORDER BY b.n`,[WS,args,READ_BYTES]);
}
async function plan(lease:string){
  return pgTransaction(async tx=>{
    // Keep all queries in this planning pass at one consistent snapshot, without locking project writers.
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await tx.query("SET LOCAL statement_timeout='10s'");
    const started=Date.now();
    const s=(await tx.query("SELECT * FROM knowledge_archive_state WHERE workspace_id=$1 AND enabled AND lease_id=$2 FOR UPDATE",[WS,lease])).rows[0];
    if(!s || Number(s.queued_index)!==Number(s.verified_index))return;
    let index=Number(s.queued_index), prev=s.queued_hash as string|null,seq=Number(s.cursor_seq),held=0;
    const baseline=!s.baseline_queued, full=Boolean(s.recovery_optin&&!baseline),kinds=full?KINDS:legacy.KINDS;
    const projectRow=(r:Source)=>full?share(r):{...legacy.share(r),reason:"legacy"};
    let scanKind=Number(s.recovery_scan_kind),scanAfter=String(s.recovery_scan_after),seal=s.recovery_seal as number|null;
    const review=new Map<string,{kind:string;id:string;version:number;reason:string|null}>();
    const nativeChanges=new Map<string,{kind:string;id:string}>();
    const canParent=(kind:string)=>{const src=nativeSchema(kind);return src&&Object.values(NATIVE_SCHEMA).some(x=>x.parents.some(p=>p.table===src.table));};
    const track=(r:Source,reason:string|null)=>{if(full)review.set(keyOf(r),{kind:r.kind,id:r.id,version:r.version,reason});};
    let records:Entry[]=[],bytes=0;
    async function flush(kind:Segment["kind"],complete=false){
      if(!records.length && kind!=="seal" && !complete)return;
      const body=stable({format:FORMAT,workspace:WS,archiveId:s.archive_id,index:++index,previous:prev,kind,seq,records,...(complete?{generationComplete:2}:{})});
      if(Buffer.byteLength(body)>MAX_BYTES)throw Error("A shared record exceeds the archive transport limit; no records acknowledged.");
      prev=sha(body);await tx.query("INSERT INTO knowledge_archive_outbox(workspace_id,idx,digest,body,record_count) VALUES($1,$2,$3,$4,$5)",[WS,index,prev,body,records.length]);records=[];bytes=0;
    }
    async function add(record:Entry){
      const size=Buffer.byteLength(stable(record));
      if(records.length && (records.length>=(baseline?100:384) || bytes+size>512*1024))await flush(baseline?"snapshot":"delta");
      records.push(record);bytes+=size;
    }
    async function apply(r:Source,group?:{members:Map<string,Member>;parents:Map<string,boolean>;puts:Change[];removes:{kind:string;id:string}[]}){
      if(!kinds.includes(r.kind))return;
      const old=group?group.members.get(keyOf(r)):(await tx.query("SELECT version,digest FROM knowledge_archive_members WHERE workspace_id=$1 AND kind=$2 AND entity_id=$3",[WS,r.kind,r.id])).rows[0];
      if(old && r.version<old.version)return;
      let projected=projectRow(r);
      let reason:string=projected.reason;
      if(r.kind!=="project" && r.project){
        let visible=group?.parents.get(r.project);
        if(!group){
          const parent=(await tx.query("SELECT entity_type AS kind,entity_id AS id,project_id AS project,version,deleted,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE workspace_id=$1 AND entity_type='project' AND entity_id=$2",[WS,r.project])).rows[0];
          visible=!!parent&&!!projectRow(parent as Source).record;
        }
        if(!visible){projected.record=undefined;projected.withheld=true;reason="project_unavailable";}
      }
      if(full&&projected.record&&nativeSchema(r.kind)&&!await nativeAncestorsEligible(tx,r)){
        projected={record:undefined,withheld:true,reason:"private"};reason="native_ancestor_unavailable";
      }
      track(r,projected.withheld&&!r.deleted?reason:null);
      if(full&&canParent(r.kind)&&Boolean(old)!==Boolean(projected.record))nativeChanges.set(keyOf(r),{kind:r.kind,id:r.id});
      if(projected.withheld)held++;
      if(!projected.record){
        if(!old)return;
        await add({kind:r.kind,id:r.id,project:r.project,version:r.version,op:"delete"});
        if(group)group.removes.push({kind:r.kind,id:r.id});
        else await tx.query("DELETE FROM knowledge_archive_members WHERE workspace_id=$1 AND kind=$2 AND entity_id=$3",[WS,r.kind,r.id]);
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
      if(group){group.puts.push({kind:r.kind,id:r.id,project:r.project,version:r.version,digest});return;}
      await tx.query("INSERT INTO knowledge_archive_members(workspace_id,kind,entity_id,project_id,version,digest,projection_version) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,kind,entity_id) DO UPDATE SET project_id=excluded.project_id,version=excluded.version,digest=excluded.digest,projection_version=excluded.projection_version",[WS,r.kind,r.id,r.project,r.version,digest,full?2:1]);
    }
    const order=["project",...kinds.filter(x=>x!=="project")];
    const scanOrder=["project",...kinds.filter(x=>x!=="project").sort()];
    let position=s.baseline_kind,after=s.baseline_after as string,done=!baseline;
    const canonical="SELECT entity_type AS kind,entity_id AS id,project_id AS project,version,deleted,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities";
    // Only batch independent non-project keys. A project visibility change/cascade is a
    // barrier, and all prior member mutations are flushed before it is applied.
    async function applyRows(rows:Source[]){
      let offset=0;
      while(offset<rows.length){
        if(rows[offset]!.kind==="project"){await apply(rows[offset++]!);continue;}
        const start=offset,keys=new Set<string>();
        while(offset<rows.length&&rows[offset]!.kind!=="project"&&!keys.has(keyOf(rows[offset]!))){
          keys.add(keyOf(rows[offset++]!));
        }
        const items=rows.slice(start,offset);
        const members=(await tx.query(`SELECT m.kind,m.entity_id AS id,m.version,m.digest FROM jsonb_to_recordset($2::jsonb) AS k(kind text,id text)
          JOIN knowledge_archive_members m ON m.workspace_id=$1 AND m.kind=k.kind AND m.entity_id=k.id`,[WS,JSON.stringify(items.map(({kind,id})=>({kind,id})))])).rows;
        const projects=[...new Set(items.filter(r=>!r.deleted&&r.project).map(r=>r.project))];
        const parents=new Map<string,boolean>();
        for(let i=0;i<projects.length;){
          const rows=(await readPrefix(tx,projects.slice(i,i+PAGE).map(id=>({kind:"project",id})))).rows as Source[];
          if(!rows.length)throw Error("Archive project check made no progress.");
          for(const row of rows)parents.set(row.id,!!projectRow(row).record);
          i+=rows.length;
        }
        const group={members:new Map(members.map(r=>[keyOf({kind:r.kind,id:r.id}),{version:r.version,digest:r.digest}])),
          parents,puts:[] as Change[],removes:[] as {kind:string;id:string}[]};
        for(const row of items)await apply(row,group);
        if(group.removes.length)await tx.query(`DELETE FROM knowledge_archive_members m USING jsonb_to_recordset($2::jsonb) k(kind text,id text)
          WHERE m.workspace_id=$1 AND m.kind=k.kind AND m.entity_id=k.id`,[WS,JSON.stringify(group.removes)]);
        if(group.puts.length)await tx.query(`INSERT INTO knowledge_archive_members(workspace_id,kind,entity_id,project_id,version,digest,projection_version)
          SELECT $1,kind,id,project,version,digest,$3 FROM jsonb_to_recordset($2::jsonb) k(kind text,id text,project text,version integer,digest text)
          ON CONFLICT(workspace_id,kind,entity_id) DO UPDATE SET project_id=excluded.project_id,version=excluded.version,digest=excluded.digest,projection_version=excluded.projection_version`,[WS,JSON.stringify(group.puts),full?2:1]);
      }
    }
    if(baseline){
      seq=s.baseline_start===null?Number((await tx.query("SELECT sync_seq FROM workspaces WHERE id=$1",[WS])).rows[0]!.sync_seq):Number(s.baseline_start);
      // Persist bounded keyset scan progress. Concurrent entity changes after baseline_start are reconciled on the delta feed.
      let remaining=64;
      while(position<order.length && remaining>0 && Date.now()-started<12000){
        const pageLimit=order[position]==="document"?1:Math.min(remaining,8);
        const q=await tx.query(canonical+" WHERE workspace_id=$1 AND entity_type=$2 AND entity_id>$3 AND NOT deleted ORDER BY entity_id LIMIT $4",[WS,order[position],after,pageLimit]);
        await applyRows(q.rows as Source[]);if(q.rows.length)after=q.rows.at(-1)!.id;
        if(q.rows.length<pageLimit){position++;after="";}remaining-=q.rows.length;
        if(q.rows.some(r=>typeof r.payload?.content==="string"&&r.payload.content.length>1024*1024))break;
      }
      done=position===order.length;
      await flush("snapshot");if(done)await flush("seal");
    }else{
      // Coalesce rapid revisions to the current canonical value. Never export old private or deleted payloads just because a worker was offline.
      // Scan a bounded, contiguous window of sequence *metadata* only. Repeated keys
      // need one projection of the current canonical row in this repeatable-read plan.
      // A deleted/missing entity with no archive membership cannot produce a retraction.
      const window=await tx.query(`WITH feed AS MATERIALIZED(
        SELECT seq,entity_type,entity_id,project_id,version FROM sync_changes WHERE workspace_id=$1 AND seq>$2 ORDER BY seq LIMIT $3
      ), first_seen AS (
        SELECT DISTINCT ON(entity_type,entity_id) min(seq) OVER(PARTITION BY entity_type,entity_id) AS seq,
          entity_type,entity_id,project_id,version
        FROM feed WHERE entity_type=ANY($4::text[]) ORDER BY entity_type,entity_id,feed.seq DESC
      ), candidates AS (
        SELECT f.seq,f.entity_type AS kind,f.entity_id AS id,f.project_id AS project,f.version
        FROM first_seen f LEFT JOIN workspace_entities e ON e.workspace_id=$1 AND e.entity_type=f.entity_type AND e.entity_id=f.entity_id
        LEFT JOIN knowledge_archive_members m ON m.workspace_id=$1 AND m.kind=f.entity_type AND m.entity_id=f.entity_id
        WHERE e.deleted=FALSE OR m.entity_id IS NOT NULL ORDER BY f.seq LIMIT $5
      ) SELECT h.hi,c.* FROM (SELECT max(seq) AS hi FROM feed) h LEFT JOIN candidates c ON TRUE ORDER BY c.seq`,
        [WS,seq,WINDOW,kinds,REAL_LIMIT+1]);
      const positions=window.rows.filter(r=>r.seq!=null);
      const hi=Number(window.rows[0]?.hi??seq);
      let consumed=0;
      while(consumed<Math.min(positions.length,REAL_LIMIT)&&Date.now()-started<12000){
        // Estimate actual uncompressed payload text in the database, *before* returning
        // JSON (TOAST disk size is not a safe response/memory bound). Always permit one
        // large item to make progress, then finish the plan after an oversized record.
        const portion=positions.slice(consumed,Math.min(consumed+PAGE,REAL_LIMIT));
        const result=await readPrefix(tx,portion);
        if(!result.rows.length)throw Error("Archive candidate scan made no progress.");
        await applyRows(result.rows as Source[]);
        consumed+=result.rows.length;seq=Number(positions[consumed-1]!.seq);
        if(result.rows.some(r=>Number(r.bytes)>READ_BYTES))break;
      }
      // Never cross an unprocessed candidate. Metadata-only gaps up to the next
      // candidate (or the window end) carry no unplanned state changes.
      seq=consumed<positions.length?Number(positions[consumed]!.seq)-1:hi;
      // Project visibility becoming shared again must also reinstate its still-shared, unchanged children.
      const rescan=(await tx.query("SELECT project_id,after_kind,after_id FROM knowledge_archive_rescan WHERE workspace_id=$1 ORDER BY project_id LIMIT 1",[WS])).rows[0];
      if(rescan){
        const ids=await tx.query(`SELECT e.entity_type AS kind,e.entity_id AS id,e.project_id AS project,e.version
          FROM workspace_entities e WHERE e.workspace_id=$1 AND e.project_id=$2 AND e.entity_type=ANY($3::text[])
          AND NOT e.deleted AND (e.entity_type,e.entity_id)>($4,$5) AND NOT EXISTS(
            SELECT 1 FROM knowledge_archive_members m WHERE m.workspace_id=e.workspace_id AND m.kind=e.entity_type
              AND m.entity_id=e.entity_id AND m.project_id=e.project_id AND m.version=e.version)
          ORDER BY e.entity_type,e.entity_id LIMIT $6`,[WS,rescan.project_id,kinds.filter(k=>k!=="project"),rescan.after_kind,rescan.after_id,PAGE+1]);
        const children=await readPrefix(tx,ids.rows.slice(0,PAGE));
        await applyRows(children.rows as Source[]);
        if(ids.rows.length===children.rows.length)await tx.query("DELETE FROM knowledge_archive_rescan WHERE workspace_id=$1 AND project_id=$2",[WS,rescan.project_id]);
        else{const last=children.rows.at(-1)!;await tx.query("UPDATE knowledge_archive_rescan SET after_kind=$3,after_id=$4 WHERE workspace_id=$1 AND project_id=$2",[WS,rescan.project_id,last.kind,last.id]);}
      }
      if(full&&Date.now()-started<12000){
        const q=(await tx.query("SELECT parent_kind,parent_id,after_kind,after_id FROM knowledge_archive_parent_queue WHERE workspace_id=$1 ORDER BY parent_kind,parent_id LIMIT 1",[WS])).rows[0];
        if(q){
          const key={kind:q.parent_kind,id:q.parent_id},page=await affectedNativeChildren(tx,key,{kind:q.after_kind,id:q.after_id});
          const portion=page.rows.slice(0,PAGE),children=(await readPrefix(tx,portion.map(r=>({...r})))).rows;
          await applyRows(children as Source[]);
          if(children.length===page.rows.length&&!page.next)await tx.query("DELETE FROM knowledge_archive_parent_queue WHERE workspace_id=$1 AND parent_kind=$2 AND parent_id=$3",[WS,key.kind,key.id]);
          else{const last=children.at(-1)!;await tx.query("UPDATE knowledge_archive_parent_queue SET after_kind=$4,after_id=$5 WHERE workspace_id=$1 AND parent_kind=$2 AND parent_id=$3",[WS,key.kind,key.id,last.kind,last.id]);}
        }
      }
      if(full&&seal===null&&Date.now()-started<12000){
        // Keyset sweep of the current data, not a replay of private historical payloads.
        // Old trusted heads stay readable; the new trusted marker closes the v2 projection.
        let budget=REAL_LIMIT;
        while(scanKind<scanOrder.length&&budget>0&&Date.now()-started<12000){
          const k=scanOrder[scanKind]!,n=Math.min(budget,PAGE);
          const ids=(await tx.query(`SELECT e.entity_type AS kind,e.entity_id AS id,e.project_id AS project,e.version
            FROM workspace_entities e WHERE e.workspace_id=$1 AND e.entity_type=$2 AND e.entity_id>$3 AND NOT e.deleted
            AND NOT EXISTS(SELECT 1 FROM knowledge_archive_members m WHERE m.workspace_id=e.workspace_id AND m.kind=e.entity_type
              AND m.entity_id=e.entity_id AND m.version=e.version AND m.projection_version=2)
            ORDER BY e.entity_id LIMIT $4`,[WS,k,scanAfter,n])).rows;
          if(!ids.length){scanKind++;scanAfter="";continue;}
          const rows=(await readPrefix(tx,ids)).rows;
          await applyRows(rows as Source[]);scanAfter=rows.at(-1)!.id;budget-=rows.length;
          if(rows.length===ids.length&&rows.length<n){scanKind++;scanAfter="";}
          if(rows.some(r=>Number(r.bytes)>READ_BYTES))break;
        }
      }
      await flush("delta");
      if(full&&seal===null&&scanKind>=scanOrder.length&&nativeChanges.size===0){
        const caught=(await tx.query(`SELECT sync_seq<=$2 AND NOT EXISTS(SELECT 1 FROM knowledge_archive_rescan WHERE workspace_id=$1)
          AND NOT EXISTS(SELECT 1 FROM knowledge_archive_parent_queue WHERE workspace_id=$1) AS done FROM workspaces WHERE id=$1`,[WS,seq])).rows[0];
        if(caught?.done){await flush("delta",true);seal=index;}
      }
    }
    if(full&&review.size){
      const changed=JSON.stringify([...review.values()]);
      await tx.query(`DELETE FROM knowledge_archive_review r USING jsonb_to_recordset($2::jsonb) i(kind text,id text,reason text) WHERE
        r.workspace_id=$1 AND r.kind=i.kind AND r.entity_id=i.id AND i.reason IS NULL`,[WS,changed]);
      await tx.query(`INSERT INTO knowledge_archive_review(workspace_id,kind,entity_id,version,reason)
        SELECT $1,kind,id,version,reason FROM jsonb_to_recordset($2::jsonb) i(kind text,id text,version int,reason text) WHERE reason IS NOT NULL
        ON CONFLICT(workspace_id,kind,entity_id) DO UPDATE SET reason=excluded.reason,version=excluded.version`,[WS,changed]);
    }
    if(full&&nativeChanges.size)await tx.query(`INSERT INTO knowledge_archive_parent_queue(workspace_id,parent_kind,parent_id)
      SELECT $1,kind,id FROM jsonb_to_recordset($2::jsonb) i(kind text,id text)
      ON CONFLICT(workspace_id,parent_kind,parent_id) DO UPDATE SET after_id='',after_kind=''`,[WS,JSON.stringify([...nativeChanges.values()])]);
    if(full)await tx.query("UPDATE knowledge_archive_state SET recovery_scan_kind=$2,recovery_scan_after=$3,recovery_seal=$4 WHERE workspace_id=$1",[WS,scanKind,scanAfter,seal]);
    await tx.query("UPDATE knowledge_archive_state SET baseline_kind=$6,baseline_after=$7,baseline_start=COALESCE(baseline_start,$4),baseline_index=CASE WHEN $8 THEN COALESCE(baseline_index,$2) ELSE NULL END,baseline_queued=$8,queued_index=$2,queued_hash=$3,cursor_seq=$4,withheld_count=withheld_count+$5 WHERE workspace_id=$1",[WS,index,prev,seq,held,position,after,done]);
  });
}
/** Re-check the current canonical visibility in one repeatable-read snapshot. Keep
 * parents unique and payload pages bounded even if queued tiny rows grew meanwhile. */
async function unsafeQueued(body:string){
  const entries=(JSON.parse(body) as Segment).records.filter(r=>r.op==="upsert");
  const bad=new Set<string>();
  if(!entries.length)return bad;
  const projectRow=entries.some(e=>e.projectionVersion===2)?share:legacy.share;
  return pgTransaction(async tx=>{
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    await tx.query("SET LOCAL statement_timeout='10s'");
    const projects=new Map<string,boolean>();
    let pos=0;
    while(pos<entries.length){
      const ids=entries.slice(pos,pos+PAGE).map(({kind,id,project,version})=>({kind,id,project,version}));
      const current=(await readPrefix(tx,ids)).rows as Source[];
      if(!current.length)throw Error("Archive privacy check made no progress.");
      const parents=[...new Set(current.filter(c=>c.kind!=="project"&&c.project&&!projects.has(c.project)).map(c=>c.project!))]
        .map(id=>({kind:"project",id}));
      let i=0;
      while(i<parents.length){
        const part=(await readPrefix(tx,parents.slice(i,i+PAGE))).rows as Source[];
        if(!part.length)throw Error("Archive parent privacy check made no progress.");
        for(const parent of part)projects.set(parent.id,!!projectRow(parent).record);
        i+=part.length;
      }
      for(const row of current)if(!projectRow(row).record||(row.kind!=="project"&&row.project&&!projects.get(row.project))||nativeSchema(row.kind)&&!await nativeAncestorsEligible(tx,row))bad.add(keyOf(row));
      pos+=current.length;
    }
    return bad;
  });
}
async function rechainWithout(lease:string,index:number,bad:Set<string>){
  await pgTransaction(async tx=>{
    const state=(await tx.query("SELECT verified_index,verified_hash FROM knowledge_archive_state WHERE workspace_id=$1 AND lease_id=$2 AND enabled FOR UPDATE",[WS,lease])).rows[0];
    if(!state||Number(state.verified_index)+1!==index)throw Error("Archive lease changed.");
    let prev=state.verified_hash;
    const queue=await tx.query("SELECT idx,body FROM knowledge_archive_outbox WHERE workspace_id=$1 AND idx>=$2 ORDER BY idx",[WS,index]);
    for(const obj of queue.rows){
      const segment=JSON.parse(obj.body) as Segment;segment.previous=prev;
      const kept:Entry[]=[];
      for(const r of segment.records){
        if(r.op==="delete"||!bad.has(keyOf(r))){kept.push(r);continue;}
        const prior=(await tx.query("SELECT project_id,version FROM knowledge_archive_published WHERE workspace_id=$1 AND kind=$2 AND entity_id=$3",[WS,r.kind,r.id])).rows[0];
        // Retract an earlier VERIFIED value only. Never publish the identifier of an unverified private record.
        if(prior)kept.push({kind:r.kind,id:r.id,project:prior.project_id,op:"delete",version:Math.max(r.version,Number(prior.version))});
        await tx.query("DELETE FROM knowledge_archive_members WHERE workspace_id=$1 AND kind=$2 AND entity_id=$3",[WS,r.kind,r.id]);
      }
      segment.records=kept;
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
    const start=Date.now();
    await plan(lease);
    const target=options.target??hiDriveTarget(archiveClient(unlockGrant(got.encrypted_grant),async t=>{
      if(!(await pgQuery("UPDATE knowledge_archive_state SET encrypted_grant=$3 WHERE workspace_id=$1 AND lease_id=$2 AND enabled AND grant_epoch=$4",[WS,lease,lockGrant(t),got.grant_epoch])).rowCount)throw Error("Archive worker lease lost.");
    }),got.remote_dir);
    let passes=1, attempts=0, identityVerified=false;
    while(attempts<Math.min(12,options.maxSegments??6)&&Date.now()-start<30000){
      const task=(await pgQuery("SELECT o.idx,o.body,o.digest,o.record_count FROM knowledge_archive_state s JOIN knowledge_archive_outbox o ON o.workspace_id=s.workspace_id AND o.idx=s.verified_index+1 WHERE s.workspace_id=$1 AND s.enabled AND s.lease_id=$2 AND s.lease_until>now()",[WS,lease])).rows[0];
      if(!task){
        if(passes>=4||Date.now()-start>=18000)break;
        const backlog=await pgQuery(`SELECT 1 FROM knowledge_archive_state s JOIN workspaces w ON w.id=s.workspace_id
          WHERE s.workspace_id=$1 AND s.enabled AND s.lease_id=$2 AND s.lease_until>now()
          AND s.verified_index=s.queued_index AND (NOT s.baseline_queued OR w.sync_seq>s.cursor_seq
            OR EXISTS(SELECT 1 FROM knowledge_archive_rescan r WHERE r.workspace_id=s.workspace_id)
            OR (s.recovery_optin AND (s.recovery_seal IS NULL OR EXISTS(SELECT 1 FROM knowledge_archive_parent_queue p WHERE p.workspace_id=s.workspace_id))))`,[WS,lease]);
        if(!backlog.rowCount)break;
        passes++;await plan(lease);continue;
      }
      attempts++;
      if(!identityVerified){await target.verifyExisting("archive-identity.json",stable({format:FORMAT,workspace:WS,archiveId:got.archive_id,account:got.account_ref}));identityVerified=true;}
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
        const rows=[...new Map((JSON.parse(task.body) as Segment).records.map(r=>[keyOf(r),{kind:r.kind,id:r.id,project:r.project,version:r.version,pv:r.projectionVersion??1,op:r.op}])).values()];
        if(rows.length){
          const refs=JSON.stringify(rows);
          await tx.query(`DELETE FROM knowledge_archive_published p USING jsonb_to_recordset($2::jsonb) i(kind text,id text,op text) WHERE
            p.workspace_id=$1 AND p.kind=i.kind AND p.entity_id=i.id AND i.op='delete'`,[WS,refs]);
          await tx.query(`INSERT INTO knowledge_archive_published(workspace_id,kind,entity_id,project_id,version,projection_version)
            SELECT $1,kind,id,project,version,pv FROM jsonb_to_recordset($2::jsonb) i(kind text,id text,project text,version int,pv int,op text)
            WHERE op='upsert' ON CONFLICT(workspace_id,kind,entity_id) DO UPDATE SET project_id=excluded.project_id,version=excluded.version,projection_version=excluded.projection_version`,[WS,refs]);
        }
        await tx.query("UPDATE knowledge_archive_outbox SET verified_at=now(),body='' WHERE workspace_id=$1 AND idx=$2",[WS,task.idx]);
      });
    }
  }catch(e){await pgQuery("UPDATE knowledge_archive_state SET last_error='Archive not verified; retained locally for retry.' WHERE workspace_id=$1 AND lease_id=$2",[WS,lease]);throw e;}
  finally{await pgQuery("UPDATE knowledge_archive_state SET lease_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND lease_id=$2",[WS,lease]);}
  return archiveStatus();
}
