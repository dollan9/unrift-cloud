import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {createHmac} from "node:crypto";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {join,basename} from "node:path";
import {tmpdir} from "node:os";
import {Pool} from "pg";
import {spawnSync} from "node:child_process";
import {getPgPool,pgQuery,pgWorkspaceTransaction,closePgPoolForTests} from "@/lib/storage/pg";
import {pgCommitEntityTx} from "@/lib/storage/pg-sync-repo";
import {encryptTokenCookie} from "@/lib/hidrive/token-store";
import {HIDRIVE_TOKEN_COOKIE} from "@/lib/hidrive/config";
import {archiveStatus} from "@/lib/knowledge-archive/engine";
import {GET as coverage} from "@/app/api/hidrive/knowledge-archive/coverage/route";
import {POST as owner,GET} from "@/app/api/hidrive/knowledge-archive/route";
import {POST as tick} from "@/app/api/internal/knowledge-archive/route";
import {POST as disconnect} from "@/app/api/hidrive/disconnect/route";
import {normalizeIncomingEntity} from "@/lib/storage/entity-codec";
const ctx=vi.hoisted(()=>({owner:true,cookie:""}));
vi.mock("@/lib/auth/current",()=>({getCurrentSession:async()=>ctx.owner?{payload:{sid:"fixture"}}:null}));
vi.mock("next/headers",()=>({cookies:async()=>({get:(k:string)=>k===HIDRIVE_TOKEN_COOKIE?{value:ctx.cookie}:undefined})}));
const enabled=process.env.UNRIFT_RECOVERY_PG_TEST==="1";
if(enabled){const url=new URL(process.env.DATABASE_URL??"");if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/unrift_recovery_test")throw Error("Disposable loopback fixture required.");}
const suite=enabled?describe:describe.skip;
const base="https://unrift-test.invalid",home="/users/archive-fixture";
const grant={accessToken:"fixture-access",refreshToken:"fixture-refresh",alias:"archive-fixture",accountId:"fixture",scope:"admin,rw",tokenType:"Bearer",updatedAt:Date.now(),accessTokenExpiresAt:Date.now()+3600_000};
const req=(action:string,origin=base)=>new Request(base+"/api/hidrive/knowledge-archive",{method:"POST",headers:{host:"unrift-test.invalid",origin,"content-type":"application/json"},body:JSON.stringify({action})});
const signed=(t=String(Math.floor(Date.now()/1000)),secret="fixture-tick")=>new Request(base+"/api/internal/knowledge-archive",{method:"POST",headers:{"x-unrift-archive-time":t,"x-unrift-archive-signature":createHmac("sha256",secret).update("unrift.archive.tick.v1\n"+t).digest("hex")}});
suite("private, first-party HiDrive archive HTTP flow (isolated PG + synthetic provider)",()=>{
 beforeAll(async()=>{
   // This suite deliberately seeds malformed synthetic private/legacy records: never contaminate the other suites' canonical fixture database.
   const url=new URL(process.env.DATABASE_URL!);
   const admin=new Pool({connectionString:url.href});
   try{await admin.query("CREATE DATABASE unrift_knowledge_archive_fixture");}finally{await admin.end();}
   url.pathname="/unrift_knowledge_archive_fixture";vi.stubEnv("DATABASE_URL",url.href);
 });
 afterAll(async()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();await closePgPoolForTests();});
 it("authenticates, retries identical immutable objects, filters protected data, paginates, verifies, replays and disables",async()=>{
  vi.stubEnv("HIDRIVE_TOKEN_KEY","fixture encryption only never production");vi.stubEnv("UNRIFT_API_TOKEN","fixture-tick");vi.stubEnv("VERCEL","1");vi.stubEnv("HIDRIVE_TOKEN_STORE","cookie");
  ctx.cookie=encryptTokenCookie(grant,process.env.HIDRIVE_TOKEN_KEY!);
  const remote=new Map<string,string>(),dirs=new Set([home]),seen:string[]=[];
  let broken="identity",homeid="fixture-home-id",alias=grant.alias;
  vi.stubGlobal("fetch",async(input:URL|string,opts:RequestInit={})=>{
   const url=new URL(input),qp=url.searchParams,api=url.pathname.replace("/2.1/",""),method=opts.method??"GET";
   expect(url.origin).toBe("https://api.hidrive.strato.com");expect(new Headers(opts.headers).get("authorization")).toBe("Bearer fixture-access");expect(opts.redirect).toBe("error");
   const path=qp.get("path")??(qp.get("dir")+"/"+qp.get("name"));seen.push(method+" "+api+" "+path);
   const js=(obj:unknown,status=200)=>Response.json(obj,{status});
   if(api==="user/me")return js({home:"root"+home,home_id:homeid,alias});
   if(!path.startsWith(home))throw Error("Unrelated directory access");
   if(api==="meta")return dirs.has(path)?js({type:"dir",path,id:path===home?homeid:path,writable:true}):js({},404);
   if(api==="dir"&&method==="POST"){dirs.add(path);return js({},201);}
   if(api==="file"&&method==="POST"){if(broken==="offline"&&path.includes("segment-"))return js({},503);if(remote.has(path))return js({},409);remote.set(path,String(opts.body));return js({},201);}
   if(api==="file"&&method==="GET"&&remote.has(path)){if((broken==="identity"&&path.endsWith("archive-identity.json"))||(broken==="receipt"&&path.includes("receipt-"))){broken="";return new Response("corrupt");}return new Response(remote.get(path));}
   if(api==="file"&&method==="GET")return js({},404);
   throw Error("Unexpected fake HiDrive call");
  });
  const put=(kind:string,id:string,project:string|null,payload:Record<string,unknown>,version=1,del=false)=>pgWorkspaceTransaction(tx=>pgCommitEntityTx(tx,{entityType:kind,entityId:id,projectId:project,version,payload,op:del?"delete":"upsert"}));
  await put("project","za-shared","za-shared",{name:"Archive knowledge demo",specifications:"Shared spec"});
  await put("task","za-task","za-shared",{title:"Shared task",claim:{leaseToken:"SENTINEL_LEASE"},history:[{detail:"SENTINEL_HISTORY"}]});
  await put("project","za-private","za-private",{name:"SENTINEL_PRIVATE_PROJECT",metadata:{visibility:"private"}});
  await put("task","za-private-child","za-private",{title:"SENTINEL_CHILD"});
  await put("channel","za-channel",null,{kind:"private",body:"SENTINEL_CHANNEL"});
  await put("message","za-message",null,{body:"SENTINEL_MESSAGE"});
  await put("owner_settings","za-owner",null,{password:"SENTINEL_OWNER"});
  await put("document","za-doc","za-shared",{content:"Current shared plan",versions:[{content:"SENTINEL_OLD_DOC"}],secret:"SENTINEL_CREDENTIAL"});
  await put("memory","za-secret",null,{scope:"global",content:"Use uc_abcdefghijkLM1234567890"});
  await put("memory","za-private-mem",null,{scope:"global",content:"SENTINEL_AGENT",metadata_json:'{"shared":false}'});
  await put("memory","za-gone",null,{scope:"global",content:"SENTINEL_DELETED"});
  await put("memory","za-gone",null,{},2,true);
  await put("graph_edge","za-edge","za-shared",{sourceId:"node-a",targetId:"node-b",relationType:"uses",x:"SENTINEL_GEOMETRY"});
  await pgWorkspaceTransaction(async tx=>{for(let i=0;i<70;i++)await pgCommitEntityTx(tx,{entityType:"memory",entityId:"za-mem-"+i,projectId:"za-shared",op:"upsert",version:1,payload:{title:"Shared memory "+i,content:"Synthetic",scope:"project"}});});
  expect(normalizeIncomingEntity("memory","m",{scope:"private",content:"x"},new Date().toISOString()).payload.localOnly).toBe(true);
  ctx.owner=false;expect((await owner(req("enable"))).status).toBe(401);expect((await GET()).status).toBe(401);ctx.owner=true;
  expect((await owner(req("enable","https://outside.invalid"))).status).toBe(403);
  expect((await tick(signed("1770000000"))).status).toBe(401);expect((await tick(signed(undefined,"wrong"))).status).toBe(401);expect(seen).toHaveLength(0);
  // Missing first acknowledgement must reuse the persisted identity; never overwrite provider objects.
  expect((await owner(req("enable"))).status).toBe(409);expect((await archiveStatus()).enabled).toBe(false);expect(remote.size).toBe(1);
  broken="receipt";expect((await owner(req("enable"))).status).toBe(503);expect((await archiveStatus()).verified).toBe(0);
  expect((await pgQuery("SELECT body FROM knowledge_archive_outbox WHERE verified_at IS NULL")).rows[0].body).toContain("snapshot");
  const cipher=(await pgQuery("SELECT encrypted_grant FROM knowledge_archive_state")).rows[0].encrypted_grant;expect(cipher).not.toContain("fixture-refresh");
  for(let i=0;i<6;i++)expect((await tick(signed())).status).toBe(200);
  let status=await (await GET()).json();expect(status.baselineVerified).toBe(true);expect(status.caughtUp).toBe(true);expect(status.verified).toBe(status.queued);
  expect(status.verifiedRecords).toBeGreaterThanOrEqual(74);expect(status.withheld).toBeGreaterThanOrEqual(4);
  const all=[...remote.values()].join("");expect(all).not.toMatch(/SENTINEL|uc_abcdefgh|fixture-refresh/);
  // Large synthetic catch-up at the owner's real signed runner endpoint. Do not fetch
  // historical payloads: most entries below are phantom deletions or excluded messages.
  await pgWorkspaceTransaction(async tx=>{
    await tx.query(`INSERT INTO sync_changes(workspace_id,entity_type,entity_id,op,version,device_id,payload)
      SELECT 'ws_default',CASE WHEN n%4=0 THEN 'message' ELSE 'graph_node' END,'phantom-'||n,'delete',1,'fixture',
      '{"content":"SENTINEL_PAST_ONLY"}'::jsonb FROM generate_series(1,17000) n`);
    await tx.query(`INSERT INTO workspace_entities(workspace_id,entity_type,entity_id,project_id,version,deleted,payload)
      SELECT 'ws_default','graph_edge','bulk-edge-'||n,CASE WHEN n%100=0 THEN 'za-private' ELSE 'za-shared' END,1,false,
        jsonb_build_object('sourceId','node-a','targetId','node-'||n,'relationType','uses','x','SENTINEL_UNSHARED_X')
      FROM generate_series(1,701) n`);
    await tx.query(`INSERT INTO sync_changes(workspace_id,entity_type,entity_id,project_id,op,version,device_id,payload)
      SELECT workspace_id,entity_type,entity_id,project_id,'upsert',1,'fixture','{}'
      FROM workspace_entities WHERE entity_id LIKE 'bulk-edge-%' ORDER BY entity_id`);
    await tx.query(`INSERT INTO sync_changes(workspace_id,entity_type,entity_id,project_id,op,version,device_id,payload)
      SELECT 'ws_default','graph_edge','bulk-edge-1','za-shared','upsert',1,'fixture','{"irrelevant":"SENTINEL_HISTORY"}'
      FROM generate_series(1,700)`);
    await tx.query("UPDATE workspaces SET sync_seq=(SELECT max(seq) FROM sync_changes WHERE workspace_id='ws_default') WHERE id='ws_default'");
  });
  const scans:number[]=[];
  for(let n=0;n<8;n++){
    const ran=await tick(signed());expect(ran.status).toBe(200);const st=await archiveStatus();scans.push(Number(st.cursor));
    if(st.caughtUp)break;
  }
  expect(scans.length).toBeLessThanOrEqual(3);expect((await archiveStatus()).caughtUp).toBe(true);
  const backlog=[...remote.entries()].filter(([k])=>k.includes("segment-")).flatMap(([,body])=>JSON.parse(body).records)
    .filter(r=>r.id.startsWith("bulk-edge-"));
  expect(backlog).toHaveLength(694);expect(new Set(backlog.map(r=>r.id)).size).toBe(694);
  expect(backlog.find(r=>r.id==="bulk-edge-701").data.targetId).toBe("node-701");
  expect([...remote.values()].join("")).not.toMatch(/SENTINEL|phantom-/);
  // A real member's tombstone must survive the SQL fast path even with no live row.
  await put("graph_edge","bulk-edge-1","za-shared",{sourceId:"node-a",targetId:"new-node",relationType:"uses"},3);
  expect((await tick(signed())).status).toBe(200);
  await pgWorkspaceTransaction(async tx=>{
    await tx.query("DELETE FROM workspace_entities WHERE entity_type='graph_edge' AND entity_id='bulk-edge-1'");
    await tx.query("INSERT INTO sync_changes(workspace_id,entity_type,entity_id,project_id,op,version,device_id,payload) VALUES('ws_default','graph_edge','bulk-edge-1','za-shared','upsert',1,'fixture','{}'),('ws_default','graph_edge','bulk-edge-1','za-shared','delete',4,'fixture','{}')");
    await tx.query("UPDATE workspaces SET sync_seq=(SELECT max(seq) FROM sync_changes WHERE workspace_id='ws_default') WHERE id='ws_default'");
  });
  expect((await tick(signed())).status).toBe(200);
  expect((await pgQuery("SELECT count(*)::int n FROM knowledge_archive_members WHERE entity_id='bulk-edge-1'")).rows[0].n).toBe(0);
  // A returning shared project must recover unchanged children, not just future writes.
  await put("project","visibility-toggle","visibility-toggle",{name:"Toggle",visibility:"private"});
  await put("graph_edge","toggle-edge","visibility-toggle",{sourceId:"x",targetId:"y",relationType:"uses"});
  expect((await tick(signed())).status).toBe(200);
  const hasToggle=async()=>Number((await pgQuery("SELECT count(*) n FROM knowledge_archive_members WHERE entity_id='toggle-edge'")).rows[0].n);
  expect(await hasToggle()).toBe(0);
  for(const [version,visibility] of [[2,"shared"],[3,"private"],[4,"shared"]] as const){
    await put("project","visibility-toggle","visibility-toggle",{name:"Toggle",visibility},version);
    expect((await tick(signed())).status).toBe(200);expect(await hasToggle()).toBe(visibility==="shared"?1:0);
  }
  // If a planning query stalls, the transaction must not move its watermark or leave
  // a half-planned remote segment. A later runner resumes from the identical cursor.
  const beforeTimeout=await archiveStatus(),beforeObjects=remote.size;
  await put("graph_edge","retry-after-lock","za-shared",{sourceId:"node-a",targetId:"node-b",relationType:"uses"});
  const locker=await getPgPool().connect();
  try{
    await locker.query("BEGIN");await locker.query("LOCK TABLE sync_changes IN ACCESS EXCLUSIVE MODE");
    expect((await tick(signed())).status).toBe(503);
  }finally{await locker.query("ROLLBACK");locker.release();}
  expect((await archiveStatus()).cursor).toBe(beforeTimeout.cursor);expect(remote.size).toBe(beforeObjects);
  expect((await tick(signed())).status).toBe(200);expect((await archiveStatus()).caughtUp).toBe(true);
  const revision="Synthetic archive contents ".repeat(690000)+"Version two 🌌"+"\0".repeat(1025)+" \ud800 \udfff";
  await put("document","za-doc","za-shared",{content:revision},2);
  await put("task","za-task","za-shared",{},2,true);
  await put("document","za-flash","za-shared",{content:"SENTINEL_REVOKED_BEFORE_TICK"});
  await put("document","za-flash","za-shared",{localOnly:true,content:"SENTINEL_REVOKED_BEFORE_TICK"},2);
  await Promise.all([tick(signed()),tick(signed())]);await tick(signed());status=await (await GET()).json();expect(status.caughtUp).toBe(true);
  // A queued record becomes private during a provider outage: neither the old body nor the private revision may be sent.
  await put("memory","za-pending-private","za-shared",{scope:"project",content:"SENTINEL_PENDING_REVOCATION"});
  broken="offline";expect((await tick(signed())).status).toBe(503);
  await put("memory","za-pending-private","za-shared",{scope:"private",content:"SENTINEL_PENDING_REVOCATION"},2);broken="";
  for(let i=0;i<3;i++)expect((await tick(signed())).status).toBe(200);
  status=await (await GET()).json();expect([...remote.values()].join("")).not.toContain("SENTINEL_PENDING_REVOCATION");
  const tmp=await mkdtemp(join(tmpdir(),"unrift-hidrive-test-"));
  try{
   for(const [name,body] of remote)await writeFile(join(tmp,basename(name)),body);
   const out=join(tmp,"recovered.json"),args=["scripts/restore-knowledge-archive.mjs",tmp,out,String(status.verified),status.verifiedHash];
   const restored=spawnSync(process.execPath,args,{encoding:"utf8"});expect(restored.status,restored.stderr).toBe(0);
   const parsed=JSON.parse(await readFile(out,"utf8"));expect(parsed.records.filter((r:{id:string})=>r.id.startsWith("za-mem-"))).toHaveLength(70);
   expect(parsed.records.find((r:{id:string})=>r.id==="za-doc").data.content).toBe(revision);expect(parsed.records.find((r:{id:string})=>r.id==="za-task")).toBeUndefined();
   expect(parsed.records.filter((r:{id:string})=>r.id.startsWith("bulk-edge-"))).toHaveLength(693);expect(parsed.records.find((r:{id:string})=>r.id==="bulk-edge-1")).toBeUndefined();
   expect(JSON.stringify(parsed)).toContain("Shared spec");expect(JSON.stringify(parsed)).not.toMatch(/SENTINEL|uc_abcdefgh/);expect(spawnSync(process.execPath,args).status).not.toBe(0);
   await pgQuery("CREATE DATABASE unrift_archive_restore_fixture");
   const local=new URL(process.env.DATABASE_URL!);local.pathname="/unrift_archive_restore_fixture";
   const env={...process.env,DATABASE_URL:local.href}, stagingArgs=["scripts/restore-knowledge-staging.mjs",tmp,String(status.verified),status.verifiedHash];
   const staged=spawnSync(process.execPath,stagingArgs,{env,encoding:"utf8",timeout:20000});expect(staged.status,staged.stderr).toBe(0);
   const target=new Pool({connectionString:local.href});
   try{
    const project=await target.query("SELECT payload FROM workspace_entities WHERE entity_type='project' AND entity_id='za-shared'");
    expect(project.rows[0].payload.specifications).toBe("Shared spec");expect(project.rows[0].payload.repoRefs).toEqual([]);
    const shared=await target.query("SELECT COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE entity_type='document' AND entity_id='za-doc'");
    expect(shared.rows[0].payload.content).toBe(revision);
    expect((await target.query("SELECT count(*)::int AS n FROM workspace_entities WHERE entity_id LIKE 'za-mem-%'")).rows[0].n).toBe(70);
   }finally{await target.end();}
   expect(spawnSync(process.execPath,stagingArgs,{env,timeout:20000}).status).not.toBe(0);
   await writeFile(join(tmp,"segment-000000000001.json"),"{}");expect(spawnSync(process.execPath,[...args.slice(0,2),join(tmp,"bad.json"),...args.slice(3)]).status).not.toBe(0);
  }finally{await rm(tmp,{recursive:true,force:true});}
  // Existing owners retain the old narrow grant until an authenticated, same-origin upgrade.
  await put("artifact","art-extra","za-shared",{name:"Safe manifest",location:"local",pathOrUrl:"/home/example/DO_NOT_EXPORT",checksum:"abc"});
  await put("document","orphan-doc","missing-real-parent",{content:"ORPHAN_DO_NOT_EXPORT"});
  await put("database","db-extra","za-shared",{name:"Extra database",properties:[{id:"p",name:"Name",type:"text"}],records:[{id:"r",values:{p:"kept cell"}}]});
  expect((await tick(signed())).status).toBe(200);
  expect([...remote.values()].join("")).not.toMatch(/Safe manifest|kept cell|ORPHAN_DO_NOT_EXPORT/);
  const oldObjects=new Map(remote);
  ctx.owner=false;expect((await owner(req("enable_recovery"))).status).toBe(401);expect((await coverage()).status).toBe(401);ctx.owner=true;
  expect((await owner(req("enable_recovery","https://other.invalid"))).status).toBe(403);
  expect((await archiveStatus()).recoveryVersion).toBe(1);
  const upgrade=await owner(req("enable_recovery"));expect(upgrade.status).toBe(200);expect((await upgrade.json()).caughtUp).toBe(false);
  for(let i=0;i<30&&!(await archiveStatus()).caughtUp;i++)expect((await tick(signed())).status).toBe(200);
  const v2=await archiveStatus();expect(v2).toMatchObject({caughtUp:true,recoveryVersion:2,recoveryBackfillVerified:true});
  for(const [path,body] of oldObjects)expect(remote.get(path)).toBe(body);
  const report=await (await coverage()).json();expect(report.byKind).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:"document",status:"missing_project",records:1}),
    expect.objectContaining({kind:"artifact",status:"verified_v2",records:1}),
    expect.objectContaining({kind:"database",status:"verified_v2",records:1})]));
  expect(JSON.stringify(report)).not.toMatch(/orphan-doc|ORPHAN_DO_NOT_EXPORT|za-shared|private-child/);
  const chain=[...remote.values()].join("");expect(chain).toContain("Safe manifest");expect(chain).toContain("kept cell");
  expect(chain).not.toMatch(/DO_NOT_EXPORT|SENTINEL|uc_abcdefgh/);expect(chain).toContain('"generationComplete":2');
  const v2dir=await mkdtemp(join(tmpdir(),"unrift-hidrive-recovery-"));
  try{
    for(const [file,body] of remote)await writeFile(join(v2dir,basename(file)),body);
    const out=join(v2dir,"recovered.json"),proc=spawnSync(process.execPath,["scripts/restore-knowledge-archive.mjs",v2dir,out,String(v2.verified),String(v2.verifiedHash)],{encoding:"utf8"});
    expect(proc.status,proc.stderr).toBe(0);
    const current=JSON.parse(await readFile(out,"utf8"));
    expect(current.records.every((r:{projectionVersion:number})=>r.projectionVersion===2)).toBe(true);
    expect(current.records.filter((r:{kind:string})=>r.kind==="graph_edge").length).toBeGreaterThan(693);
    expect(current.records.find((r:{id:string})=>r.id==="za-doc").data.content).toBe(revision);
    expect(current.records.find((r:{id:string})=>r.id==="db-extra").data.records[0].values.p).toBe("kept cell");
  }finally{await rm(v2dir,{recursive:true,force:true});}
  // Only an actual arriving shared project can release the orphan, never a placeholder.
  await put("project","missing-real-parent","missing-real-parent",{name:"Real eligible parent"});
  for(let i=0;i<8;i++){expect((await tick(signed())).status).toBe(200);if((await archiveStatus()).caughtUp)break;}
  expect((await (await coverage()).json()).byKind).not.toContainEqual(expect.objectContaining({status:"missing_project"}));
  const disable=await owner(req("disable"));expect(disable.status).toBe(200);expect((await pgQuery("SELECT encrypted_grant FROM knowledge_archive_state")).rows[0].encrypted_grant).toBeNull();
  const calls=seen.length;expect((await tick(signed())).status).toBe(200);expect(seen.length).toBe(calls);
  homeid="foreign-home";alias="foreign";expect((await owner(req("enable"))).status).toBe(409);homeid="fixture-home-id";alias=grant.alias;
  expect((await owner(req("enable"))).status).toBe(409);expect((await owner(req("enable_recovery"))).status).toBe(200);
  expect((await disconnect(req("disconnect"))).status).toBe(200);expect((await archiveStatus()).enabled).toBe(false);expect(remote.size).toBeGreaterThan(4);
 },120000);
});
