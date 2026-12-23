import {gzipSync,gunzipSync} from "node:zlib";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { getAgentsStore } from "@/lib/agents/store";
import { AGENT_CONNECTOR_SETUP, connectorSetupPrompt } from "@/lib/agents/connector-setup";
import { AgentInvitationsStore } from "@/lib/agents/invitations";
import { ConnectionsStore, resetConnectionsStoreForTests } from "@/lib/connections/store";
import { closePgPoolForTests, pgHealthCheck, pgWorkspaceTransaction, pgQuery } from "@/lib/storage/pg";
import { resetWorkspaceStoreForTests } from "@/lib/workspace";
import { WorkspaceStore } from "@/lib/workspace/store";
import { GATEWAY_CAPABILITIES } from "@/lib/workspace/gateway";
import type { Handoff, IntelligenceItem, KnowledgeDoc, Project, ProjectContextBundle, ProjectDiscoveryMatch, ProjectChangesSince, Task } from "@/lib/workspace/types";
import { POST as execute } from "@/app/api/gateway/execute/route";
import { POST as mcp } from "@/app/api/mcp/route";
import { POST as enroll } from "@/app/api/agents/enroll/route";
import { GET as pull, POST as push } from "@/app/api/cloud-sync/route";
import { pgCommitEntityTx } from "@/lib/storage/pg-sync-repo";

// This integration fixture intentionally requires a dedicated, local, disposable test database.
// It never connects to a configured production database.
const enabled = process.env.UNRIFT_RECOVERY_PG_TEST === "1";
if (enabled) {
  const dsn = new URL(process.env.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost"].includes(dsn.hostname) || dsn.pathname !== "/unrift_recovery_test") {
    throw new Error("Recovery fixture requires the disposable loopback unrift_recovery_test database.");
  }
}
const suite = enabled ? describe : describe.skip;
const base = "https://unrift-test.invalid";

function request(path: string, data: unknown, accessToken?: string) {
  return new Request(base + path, { method: "POST", headers: {
    "Content-Type": "application/json", host: "unrift-test.invalid",
    ...(accessToken ? { Authorization: "Bearer " + accessToken } : {}),
  }, body: JSON.stringify(data) });
}

async function rest<T>(accessToken: string, op: string, args: Record<string, unknown> = {}, status = 200): Promise<T> {
  const res = await execute(request("/api/gateway/execute", { op, args }, accessToken));
  const body = await res.json();
  expect(res.status, `${op}: ${body.error ?? ""}`).toBe(status);
  expect(body.ok).toBe(status === 200);
  return body.result as T;
}

async function rpc<T>(accessToken: string, name: string, args: Record<string, unknown>): Promise<T> {
  const res = await mcp(request("/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: {name, arguments: args} }, accessToken));
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body.error ?? body.result?.isError, name).toBeFalsy();
  return body.result.structuredContent as T;
}

async function onboard(platformId: string, name: string) {
  const invitations = new AgentInvitationsStore();
  const invite = await invitations.createInvitation({platformId, permissionProfile:"full_workspace",baseUrl:base});
  const response = await enroll(request("/api/agents/enroll", {inviteCode:invite.inviteCode,name,role:"Synthetic collaborator"}));
  expect(response.status).toBe(201);
  const grant = await response.json();
  expect(grant.accessToken).toMatch(/^uc_/);
  const identity = await rest<{identity:{id:string,scopes:string[]}}>(grant.accessToken,"agent.self");
  expect(identity.identity.id).toMatch(/^agt_/);
  expect(GATEWAY_CAPABILITIES.every(cap=>identity.identity.scopes.includes(cap.scope))).toBe(true);
  return { token:grant.accessToken as string, agentId:identity.identity.id };
}

suite("UNRIFT cross-provider canonical project workflow (isolated PostgreSQL)", () => {
  it("round-trips an unchanged 200-change Desktop batch including 1025 NULs, lone surrogates and unsafe nested keys without corrupting indexed data",async()=>{
    const store=new WorkspaceStore({mode:"postgres",filePath:null});
    resetWorkspaceStoreForTests(store);
    const conns=new ConnectionsStore({mode:"postgres",filePath:null});
    resetConnectionsStoreForTests(conns);
    const grant=(await conns.createConnection({name:"Unicode desktop",category:"desktop",hostId:"unrift-desktop",method:"oauth",profile:"full_workspace"})).accessToken;
    const project=await rest<Project>(grant,"project.create",{name:"Unicode fixture"});
    const projectId=project.id,id="unicode-doc-"+randomBytes(4).toString("hex");
    const text="Å漢🌌 prefix "+"\0".repeat(1025)+" \ud800 lone-high \udfff lone-low tail";
    const oddKey="odd\0\ud800",indexKey="__unrift_index_key_"+Buffer.from(JSON.stringify(oddKey)).toString("base64url");
    const nested={ [oddKey]:["🛠️",{"\0":"\udfff"}], [indexKey]:"separate","literal\\u0000":"literal\\u0000" };
    const changes=Array.from({length:200},(_,i)=>({entityType:"document",entityId:id+i,projectId,op:"upsert",baseVersion:0,clientMutationId:id+"mut"+i,payload:{title:"Unicode doc "+i,content:i===104?text:"Visible astral 🌌",versions:[{version:1,content:"Synthetic revision",summary:"",nested:i===104?nested:{}}]}}));
    const safeText=JSON.stringify({deviceId:"unicode-fixture",changes});
    const post=()=>push(new Request(base+"/api/cloud-sync",{method:"POST",headers:{authorization:"Bearer "+grant,"Content-Type":"application/json"},body:safeText}));
    const before=(await pgQuery("SELECT sync_seq FROM workspaces WHERE id='ws_default'")).rows[0].sync_seq;
    const r=await post();const applied=await r.json();expect(r.status,applied.error).toBe(200);expect(applied.accepted).toBe(200);
    const again=await (await post()).json();expect(again.accepted).toBe(0);expect(again.skippedDuplicate).toBe(200);expect(again.currentSeq).toBe(applied.currentSeq);
    const docid=id+104;
    const p=await pull(new Request(base+"/api/cloud-sync?since="+before+"&limit=250",{headers:{authorization:"Bearer "+grant}}));
    const sync=(await p.json()).sync;const item=sync.changes.find((row:{entityId:string})=>row.entityId===docid);
    expect(item.payload.content).toBe(text);expect(item.payload.versions[0].nested).toEqual(nested);
    const d=await rest<KnowledgeDoc>(grant,"doc.get",{id:docid});expect(d.content).toBe(text);
    expect((await pgQuery("SELECT count(*)::int AS n FROM workspace_entities WHERE project_id=$1 AND payload_exact IS NOT NULL",[projectId])).rows[0].n).toBe(1);
    const correct=await push(request("/api/cloud-sync",{changes:[{entityType:"document",entityId:docid,projectId,baseVersion:1,clientMutationId:id+"rev",payload:{title:"Fresh title",content:text+" revised"}}]},grant));expect((await correct.json()).accepted).toBe(1);
    const stale=await push(request("/api/cloud-sync",{changes:[{entityType:"document",entityId:docid,projectId,baseVersion:1,clientMutationId:id+"stale",payload:{content:text+" stale"}}]},grant));const conflicts=await stale.json();expect(conflicts.conflicts).toHaveLength(1);
    const cp=(await pgQuery("SELECT client_payload_exact,server_payload_exact FROM sync_conflicts WHERE id=$1",[conflicts.conflicts[0].id])).rows[0];
    expect(cp.client_payload_exact.content).toBe(text+" stale");expect(cp.server_payload_exact.content).toBe(text+" revised");
    const snap=await store.exportSnapshot();expect(snap.data.docs.find(x=>x.id===docid)?.content).toBe(text+" revised");
    const cloud=await rest<KnowledgeDoc>(grant,"doc.create",{projectId,scope:"project",title:"Cloud\0title",content:text});expect((await rest<KnowledgeDoc>(grant,"doc.get",{id:cloud.id})).content).toBe(text);
    const refused=await push(request("/api/cloud-sync",{changes:[{entityType:"document",entityId:"bad\0identifier",projectId,payload:{content:"not stored"}}]},grant));expect(refused.status).toBe(400);
  });
  it("returns durable per-mutation receipts, preserves explicit reviews, and permits partial-batch retry",async()=>{
    resetWorkspaceStoreForTests(new WorkspaceStore({mode:"postgres",filePath:null}));
    const conns=new ConnectionsStore({mode:"postgres",filePath:null});resetConnectionsStoreForTests(conns);
    const grant=(await conns.createConnection({name:"Receipts desktop",category:"desktop",hostId:"unrift-desktop",method:"oauth",profile:"full_workspace"})).accessToken;
    const project=await rest<Project>(grant,"project.create",{name:"Mixed batch fixture"});
    const dev="receipt_"+randomBytes(5).toString("hex");
    const up=async(changes:unknown[],code=200)=>{const r=await push(request("/api/cloud-sync",{deviceId:dev,changes},grant));const x=await r.json();expect(r.status,x.error).toBe(code);return x;};
    const row=(i:number,side:string,baseVersion=0)=>({entityType:"document",entityId:dev+"d"+i,op:"upsert",projectId:project.id,baseVersion,contentHash:side+i,clientMutationId:side+i,payload:{title:"Synthetic "+i,content:side+i,updatedAt:"2026-01-01T00:00:00Z",createdAt:"2026-01-01T00:00:00Z"}});
    await up(Array.from({length:13},(_,i)=>row(i,"remote")));
    const batch=Array.from({length:200},(_,i)=>row(i,"offline"));
    const first=await up(batch);
    expect([first.receiptVersion,first.accepted,first.conflicts.length,first.mutationReceipts.length]).toEqual([1,187,13,200]);
    const conflictIds=first.conflicts.map((c:{id:string})=>c.id);
    // Simulate real pre-upgrade rows: accepted changes exist, dated conflicts exist, no receipts yet.
    await pgQuery("DELETE FROM sync_mutation_receipts WHERE device_id=$1",[dev]);
    for(let n=0;n<4;n++){
      await pgQuery(`INSERT INTO sync_conflicts(id,workspace_id,entity_type,entity_id,device_id,base_version,server_version,client_payload,server_payload,client_payload_exact,server_payload_exact,created_at)
        SELECT id||$2,workspace_id,entity_type,entity_id,device_id,base_version,server_version,client_payload,server_payload,client_payload_exact,server_payload_exact,created_at+interval '1 second'
        FROM sync_conflicts WHERE id=ANY($1::text[])`,[conflictIds,"x"+n]);
    }
    await pgQuery(readFileSync("migrations/011_sync_mutation_receipts.sql","utf8").match(/WITH groups AS[\s\S]*?g.original<>g.id;/)![0]);
    expect((await pgQuery("SELECT count(*)::int n,count(*) FILTER (WHERE duplicate_of IS NULL)::int canonical,count(*) FILTER (WHERE resolved)::int resolved FROM sync_conflicts WHERE device_id=$1",[dev])).rows[0]).toEqual({n:65,canonical:13,resolved:0});
    for(let attempt=0;attempt<5;attempt++){
      const retry=await up(batch);
      expect([retry.accepted,retry.skippedDuplicate,retry.conflicts.length,retry.currentSeq]).toEqual([0,187,13,first.currentSeq]);
      expect(retry.mutationReceipts.map((r:{clientMutationId:string})=>r.clientMutationId)).toEqual(batch.map(c=>c.clientMutationId));
      expect(retry.conflicts.map((c:{id:string})=>c.id)).toEqual(conflictIds);
      expect(retry.mutationReceipts[0]).toMatchObject({status:"conflict",entityId:batch[0]!.entityId,contentHash:"offline0",serverVersion:1,conflictId:conflictIds[0],conflictResolved:false});
      expect(retry.mutationReceipts[13]).toMatchObject({status:"duplicate",serverVersion:1});
    }
    // A subsequent server edit never mutates the original conflict pair or accepted receipt.
    await up([row(0,"later",1),row(13,"later",1)]);
    const after=await up([batch[0],batch[13]]);
    expect(after.mutationReceipts.map((r:{status:string;serverVersion:number})=>[r.status,r.serverVersion])).toEqual([["conflict",1],["duplicate",1]]);
    expect(after.conflicts[0].id).toBe(conflictIds[0]);
    const changed={...batch[0]!,payload:{content:"different content with reused ID"}};
    await up([row(300,"must_rollback"),changed],409);
    expect((await pgQuery("SELECT count(*)::int n FROM workspace_entities WHERE entity_id=$1",[dev+"d300"])).rows[0].n).toBe(0);
    const newer=await up([row(0,"different local edit")]);expect(newer.conflicts[0].id).not.toBe(conflictIds[0]);
    const same=await up([{...row(13,"later",1),clientMutationId:"another-same-content"}]);
    expect(same.mutationReceipts[0]).toMatchObject({status:"duplicate",serverVersion:2});
    await up([row(13,"laterAgain",2)]);
    expect((await up([{...row(13,"later",1),clientMutationId:"another-same-content"}])).mutationReceipts[0]).toMatchObject({status:"duplicate",serverVersion:2});
    // An explicit prior human review remains a conflict receipt, never misreported as an accepted upload.
    await pgQuery("UPDATE sync_conflicts SET resolved=true,resolution='keep_server' WHERE id=$1",[conflictIds[0]]);
    expect((await up([batch[0]])).mutationReceipts[0]).toMatchObject({status:"conflict",conflictResolved:true,conflictId:conflictIds[0]});
    expect((await pgQuery("SELECT count(*)::int n FROM sync_conflicts WHERE device_id=$1",[dev])).rows[0].n).toBe(66);
  });
  afterAll(async ()=> {
    resetConnectionsStoreForTests();
    resetWorkspaceStoreForTests();
    await closePgPoolForTests();
  });

  it("backfills legacy canonical rows missing corresponding feed entries exactly once", async () => {
    const health = await pgHealthCheck();
    expect(health.appliedMigrations).toContain("008_recovery_history_baseline");
    const id = "fixture_legacy_channel_"+randomBytes(5).toString("hex");
    const protectedId="fixture_protected_settings_"+randomBytes(5).toString("hex");
    await pgWorkspaceTransaction(async client=>{
      await client.query(
        `INSERT INTO workspace_entities(workspace_id,entity_type,entity_id,version,deleted,payload,search_text)
          VALUES ('ws_default','channel',$1,1,FALSE,jsonb_build_object('id',$1::text,'name','legacy fixture'),'legacy fixture'),
                 ('ws_default','owner_settings',$2,1,FALSE,jsonb_build_object('id',$2::text,'synthetic',TRUE),'')`,
        [id,protectedId]
      );
      const migration=readFileSync("migrations/008_recovery_history_baseline.sql","utf8");
      await client.query(migration);
      await client.query(migration);
    });
    const feed=await pgQuery<{entity_id:string,device_id:string,version:number}>("SELECT entity_id,device_id,version FROM sync_changes WHERE entity_id IN ($1,$2)",[id,protectedId]);
    expect(feed.rows).toEqual([{entity_id:id,device_id:"cloud-recovery-baseline",version:1}]);
  });

  it("uses the same canonical grants and transport parity for each registered agent provider", async () => {
    const conns = new ConnectionsStore({mode:"postgres",filePath:null});
    resetConnectionsStoreForTests(conns);
    resetWorkspaceStoreForTests(new WorkspaceStore({mode:"postgres",filePath:null}));
    const store = getAgentsStore();
    let projectId = "";
    for (const platformId of Object.keys(AGENT_CONNECTOR_SETUP) as Array<keyof typeof AGENT_CONNECTOR_SETUP>) {
      const issued = await store.registerAgent({name:"Fixture " + platformId,platformId,permissionProfile:"full_workspace"});
      const guide = connectorSetupPrompt(platformId,base,issued.agent.id);
      expect(guide).not.toContain(issued.accessToken);
      expect(guide).not.toContain(issued.refreshToken);
      expect((await conns.getConnection(issued.connectionId)).status).toBe("authorized");
      const identity=await rest<{identity:{id:string,scopes:string[]}}>(issued.accessToken,"agent.self");
      expect(identity.identity.id).toBe(issued.agent.id);
      expect((await store.getAgent(issued.agent.id))?.connectionState).toBe("idle");
      expect(GATEWAY_CAPABILITIES.every(cap=>identity.identity.scopes.includes(cap.scope))).toBe(true);
      const mcpIdentity=await rpc<typeof identity>(issued.accessToken,"unrift_agent_bootstrap",{});
      expect(mcpIdentity.identity).toEqual(identity.identity);
      expect((await conns.getConnection(issued.connectionId)).lastOp).toBe("mcp:unrift_agent_bootstrap");
      if (!projectId) projectId=(await rest<Project>(issued.accessToken,"project.create",{name:"Provider parity fixture"})).id;
      expect((await rpc<Project>(issued.accessToken,"unrift_execute",{op:"project.get",args:{projectId}})).id).toBe(projectId);
    }
    const limited=await store.registerAgent({name:"Fixture restricted Muse",platformId:"muse",permissionProfile:"readonly",allowedProjectIds:[]});
    await rest(limited.accessToken,"project.get",{projectId},403);
    const denied=await mcp(request("/api/mcp",{jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"unrift_execute",arguments:{op:"project.create",args:{name:"Denied"}}}},limited.accessToken));
    expect((await denied.json()).result.isError).toBe(true);
    expect((await conns.getConnection(limited.connectionId)).lastError).toBeTruthy();
    await rest(limited.accessToken,"agent.self");
    expect((await conns.getConnection(limited.connectionId)).lastError).toBeNull();
    await store.revokeAgent(limited.agent.id);
    await rest(limited.accessToken,"agent.self",{},401);
  });

  it("shares one live project across REST autonomous agents, coding MCP, web OAuth and fresh server instance", async () => {
    expect((await pgHealthCheck()).ok).toBe(true);
    const conns = new ConnectionsStore({mode:"postgres",filePath:null});
    resetConnectionsStoreForTests(conns);
    resetWorkspaceStoreForTests(new WorkspaceStore({mode:"postgres",filePath:null}));
    const coordinator = await onboard("chatgpt-dots","Fixture coordinator Dot");
    const worker = await onboard("gemini-agent","Fixture autonomous worker");
    expect(worker.agentId).not.toBe(coordinator.agentId);
    const coding = await conns.createConnection({name:"Fixture coding MCP",category:"desktop",hostId:"antigravity",method:"remote-mcp",profile:"full_workspace"});

    // Actual public-client PKCE exchange for a synthetic browser connector. Owner approval is
    // represented by the persisted profile grant and OAuth code; no real browser/login is used.
    const client = await conns.registerOAuthClient({clientName:"Fixture Claude Web",redirectUris:[base+"/callback"]});
    const web = await conns.createConnection({name:"Fixture Claude Web",category:"web",hostId:"claude-web",method:"oauth",profile:"full_workspace"});
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const code = await conns.createOAuthCode({clientId:client.clientId,connectionId:web.connection.id,redirectUri:base+"/callback",codeChallenge:challenge,scopes:web.connection.scopes});
    const webGrant = await conns.exchangeOAuthCode({code,clientId:client.clientId,redirectUri:base+"/callback",codeVerifier:verifier});
    expect(webGrant.connection.id).not.toBe(coding.connection.id);

    // Coordinator creates exactly one project through authenticated REST.
    const marker = randomBytes(6).toString("hex");
    const name = `Synthetic Sky Workshop ${marker}`;
    const project = await rest<Project>(coordinator.token,"project.create",{
      name,objective:"Create a lightweight cooperative fictional game",requirements:["Stable frame pacing","Readable controls","No fabricated evidence"],specifications:"Use reproducible tests."
    });
    const projectId = project.id;

    // Coding AI and browser AI immediately discover the same ID, not duplicate projects.
    const discovery = await rpc<{matches:ProjectDiscoveryMatch[],recommendedProjectId:string|null}>(coding.accessToken,"unrift_discover_project",{query:name});
    expect(discovery.matches.some(m=>m.project.id===projectId)).toBe(true);
    expect(discovery.recommendedProjectId).toBe(projectId);
    const webProject = await rest<Project>(webGrant.accessToken,"project.get",{projectId});
    expect(webProject.requirements).toEqual(project.requirements);

    const brief = await rest<KnowledgeDoc>(webGrant.accessToken,"doc.create",{projectId,scope:"project",title:"Fixture game design",content:"# Core loop\nRepair a floating workshop with teammates.",tags:["synthetic"]});
    const memory = await rest<IntelligenceItem>(webGrant.accessToken,"knowledge.contribute",{projectId,scope:"project",kind:"memory",title:"Fixture performance decision",content:"Prefer predictable lightweight rendering."});
    expect(memory.verification).toBe("unverified");

    const task = await rpc<Task>(coding.accessToken,"unrift_execute",{op:"task.create",args:{projectId,title:"Validate movement prototype",acceptanceCriteria:["Record passing synthetic tests"]}});
    const claimed = await rpc<Task>(coding.accessToken,"unrift_execute",{op:"task.claim",args:{taskId:task.id}});
    expect(claimed.claim?.assistantId).toBe(coding.connection.assistantId);
    await rest(worker.token,"task.claim",{taskId:task.id},409);
    await rest(worker.token,"task.claim",{taskId:task.id,assistantId:coding.connection.assistantId,assistantName:"Spoof attempt"},403);
    await rest(worker.token,"task.update",{taskId:task.id,description:"Unauthorized edit to active claim"},409);
    await rest(worker.token,"task.heartbeat",{taskId:task.id,leaseToken:claimed.claim?.leaseToken},409);
    await rest(worker.token,"task.release",{taskId:task.id},403);

    await rest(worker.token,"task.update",{taskId:task.id,expectedVersion:task.version,status:"done"},409);

    // Passing evidence is required before completion; completing agent uses current version/lease.
    await rest(coding.accessToken,"task.update",{taskId:task.id,leaseToken:claimed.claim?.leaseToken,expectedVersion:claimed.version,status:"done"},422);
    await rpc(coding.accessToken,"unrift_execute",{op:"task.evidence",args:{taskId:task.id,summary:"Synthetic movement test passed",commands:["fixture test"],passed:true}});
    const updated = await rest<Task>(coding.accessToken,"task.get",{taskId:task.id});
    const done = await rpc<Task>(coding.accessToken,"unrift_execute",{op:"task.update",args:{taskId:task.id,expectedVersion:updated.version,leaseToken:claimed.claim?.leaseToken,status:"done"}});
    expect(done.status).toBe("done");

    const nextTask = await rest<Task>(coordinator.token,"task.create",{projectId,title:"Continue terrain prototype"});
    await rest(coordinator.token,"agent.task.delegate",{taskId:nextTask.id,targetAgentId:worker.agentId,note:"Continue the same project and read the design."});
    const checkpoint = await rest<{id:string}>(coding.accessToken,"checkpoint.create",{projectId,label:"Movement complete",summary:"Verified prototype and next work queued",verificationPassed:true});
    const handoff = await rest<Handoff>(coordinator.token,"handoff.create",{projectId,taskId:nextTask.id,targetAssistant:worker.agentId,currentState:"Movement verified; terrain next",nextSteps:["Inspect shared design","Claim terrain task"],knowledgeRefs:[memory.id],checkpointId:checkpoint.id});

    // New server instance, same PostgreSQL records and independently minted credential.
    resetWorkspaceStoreForTests(new WorkspaceStore({mode:"postgres",filePath:null}));
    resetConnectionsStoreForTests(new ConnectionsStore({mode:"postgres",filePath:null}));
    const workerSelf = await rest<{identity:{id:string},assignedTasks:Task[],messages:{taskId:string}[],pendingHandoffs:Handoff[]}>(worker.token,"agent.self");
    expect(workerSelf.identity.id).toBe(worker.agentId);
    expect(workerSelf.assignedTasks.some(t=>t.id===nextTask.id)).toBe(true);
    expect(workerSelf.messages.some(m=>m.taskId===nextTask.id)).toBe(true);
    expect(workerSelf.pendingHandoffs.some(h=>h.id===handoff.id)).toBe(true);

    const context = await rpc<ProjectContextBundle>(coding.accessToken,"unrift_bootstrap",{projectId});
    expect(context.project.id).toBe(projectId);
    expect(context.completedWork.some(t=>t.id===task.id)).toBe(true);
    expect(context.remainingWork.some(t=>t.id===nextTask.id)).toBe(true);
    expect(context.latestCheckpoint?.id).toBe(checkpoint.id);
    expect(context.latestHandoff?.id).toBe(handoff.id);
    expect(context.knowledge.some(k=>k.id===brief.id || k.id===memory.id)).toBe(true);
    const delta = await rest<ProjectChangesSince>(worker.token,"project.changes_since",{projectId,sinceSeq:0});
    expect(delta.changeCount).toBeGreaterThan(5);

    // Separate restricted profile cannot see the workspace's project or write to it.
    const denied = await conns.createConnection({name:"Fixture restricted read-only",category:"web",hostId:"custom",method:"api",profile:"readonly",allowedProjectIds:[]});
    await rest(denied.accessToken,"project.get",{projectId},403);
    await rest(denied.accessToken,"project.create",{name:"Unauthorized"},403);
    const list = await rest<Project[]>(coordinator.token,"project.list");
    expect(list.filter(p=>p.name===name)).toHaveLength(1);
    // No browser session or desktop process was needed for any of the canonical work.
  });
  it("preserves Cloud data on stale/unversioned writes and restores every page in order", async () => {
    const conns = new ConnectionsStore({mode:"postgres",filePath:null});
    resetConnectionsStoreForTests(conns);
    resetWorkspaceStoreForTests(new WorkspaceStore({mode:"postgres",filePath:null}));
    const desktop = await conns.createConnection({name:"Fixture recovery desktop",category:"desktop",hostId:"unrift-desktop",method:"oauth",profile:"full_workspace"});
    const other = await conns.createConnection({name:"Fixture second writer",category:"web",hostId:"claude-web",method:"oauth",profile:"full_workspace"});
    const grant = desktop.accessToken;
    const project = await rest<Project>(grant,"project.create",{name:"Fixture CAS and pagination "+randomBytes(4).toString("hex"),objective:"Preserve Cloud context",requirements:["Do not lose requirements"],specifications:"Complete test evidence"});
    const projectId = project.id;
    async function upload(token:string, changes:Record<string,unknown>[], expectedStatus=200) {
      const res = await push(request("/api/cloud-sync",{deviceId:"synthetic-recovery",protocolVersion:3,changes},token));
      const data = await res.json();
      expect(res.status,data.error).toBe(expectedStatus);
      return data;
    }
    const invalid = await upload(grant,[{entityType:"project",entityId:projectId,projectId,op:"upsert",baseVersion:0,payload:{id:projectId,name:"Rejected blind overwrite"}}]);
    expect(invalid.accepted).toBe(0);
    expect(invalid.conflicts).toHaveLength(1);
    expect((await rest<Project>(other.accessToken,"project.get",{projectId})).name).toBe(project.name);
    const valid = await upload(grant,[{entityType:"project",entityId:projectId,projectId,op:"upsert",baseVersion:project.version,payload:{id:projectId,name:"Renamed from authorized desktop"}}]);
    expect(valid.accepted).toBe(1);
    const canonical = await rest<Project>(other.accessToken,"project.get",{projectId});
    expect(canonical.requirements).toEqual(project.requirements);
    expect(canonical.specifications).toBe(project.specifications);
    expect(canonical.name).toBe("Renamed from authorized desktop");

    // Two writers holding the same version cannot both replace it.
    const writes = await Promise.all([
      upload(grant,[{entityType:"project",entityId:projectId,projectId,baseVersion:canonical.version,payload:{id:projectId,name:"Writer A"}}]),
      upload(other.accessToken,[{entityType:"project",entityId:projectId,projectId,baseVersion:canonical.version,payload:{id:projectId,name:"Writer B"}}]),
    ]);
    expect(writes.reduce((n,x)=>n+x.accepted,0)).toBe(1);
    expect(writes.reduce((n,x)=>n+x.conflicts.length,0)).toBe(1);

    // Semantic graph relations are retained, but UI coordinates and credential fields are not.
    const prefix = "fixture_" + randomBytes(5).toString("hex");
    const graph = await upload(grant,[
      {entityType:"graph_node",entityId:prefix+"_node",projectId,baseVersion:0,payload:{entityType:"project",entityRefId:projectId,label:"Project relationship",x:101,y:202,metadata:{secret:"not-an-actual-secret",layout:"unwanted"}}},
      {entityType:"graph_edge",entityId:prefix+"_edge",projectId,baseVersion:0,payload:{sourceId:prefix+"_node",targetId:prefix+"_node",relationType:"related",weight:1,layout:{x:1,y:2}}}
    ]);
    expect(graph.accepted).toBe(2);

    const data = Array.from({length:603},(_,i)=>({entityType:"memory",entityId:`${prefix}_memory_${i}`,projectId,baseVersion:0,clientMutationId:`${prefix}_mutation_${i}`,payload:{title:`Synthetic record ${i}`,content:"Verified fixture record",projectId}}));
    expect((await upload(grant,data)).accepted).toBe(603);
    const replay = await upload(grant,data);
    expect(replay.accepted).toBe(0);
    expect(replay.skippedDuplicate).toBe(603);

    // New installation: paging advances only to the last received sequence and must not jump to head.
    let cursor = 0;
    const seen = new Set<string>();
    let pages = 0;
    let semanticNode:any = null;
    let semanticEdge:any = null;
    while (true) {
      const response = await pull(new Request(`${base}/api/cloud-sync?since=${cursor}&limit=200`,{headers:{Authorization:"Bearer "+other.accessToken}}));
      expect(response.status).toBe(200);
      const sync = (await response.json()).sync;
      pages++;
      if (sync.changes.length) {
        expect(sync.changes[0].seq).toBeGreaterThan(cursor);
        for (const change of sync.changes) {
          expect(change.seq).toBeGreaterThan(cursor);
          cursor = change.seq;
          if(change.entityId.startsWith(prefix+"_memory_")) seen.add(change.entityId);
          if(change.entityId===prefix+"_node") semanticNode=change.payload;
          if(change.entityId===prefix+"_edge") semanticEdge=change.payload;
        }
        expect(sync.nextSeq).toBe(cursor);
      }
      if (!sync.hasMore) {expect(cursor).toBe(sync.currentSeq);break;}
      expect(pages).toBeLessThan(20);
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(seen.size).toBe(603);
    const projectSeen=new Set<string>();
    let projectCursor=0;
    for(let page=0;page<20;page++) {
      const delta=await rest<ProjectChangesSince>(other.accessToken,"project.changes_since",{projectId,sinceSeq:projectCursor});
      for(const item of delta.changes) if(item.entityId.startsWith(prefix+"_memory_")) projectSeen.add(item.entityId);
      expect(delta.nextSeq).toBeGreaterThanOrEqual(projectCursor);
      projectCursor=delta.nextSeq;
      if(!delta.hasMore) break;
    }
    expect(projectSeen.size).toBe(603);
    // Full snapshots must not be capped at the UI's 500-row display limit.
    const snapshot = await new WorkspaceStore({mode:"postgres",filePath:null}).exportSnapshot();
    expect(WorkspaceStore.verifySnapshot(snapshot)).toBe(true);
    expect(snapshot.data.intelligence.filter(x=>x.id.startsWith(prefix+"_memory_"))).toHaveLength(603);
    expect(new Set(snapshot.data.syncChanges.filter(x=>x.entityId.startsWith(prefix+"_memory_")).map(x=>x.entityId)).size).toBe(603);
    expect(snapshot.data.syncChanges.some(x=>x.entityId===prefix+"_edge")).toBe(true);
    const dir=mkdtempSync(join(tmpdir(),"unrift-isolated-snapshot-"));
    try {
      const file=join(dir,"fresh.json");
      await WorkspaceStore.restoreToIsolated(snapshot,file);
      const restored = await new WorkspaceStore({mode:"file",filePath:file}).exportSnapshot();
      expect(restored.data.intelligence.filter(x=>x.id.startsWith(prefix+"_memory_"))).toHaveLength(603);
      const existing=join(dir,"existing.json");
      writeFileSync(existing,"do-not-overwrite",{mode:0o600});
      await expect(WorkspaceStore.restoreToIsolated(snapshot,existing)).rejects.toMatchObject({code:"EEXIST"});
      expect(readFileSync(existing,"utf8")).toBe("do-not-overwrite");
    } finally { rmSync(dir,{recursive:true,force:true}); }

    expect(semanticNode?.entityRefId).toBe(projectId);
    expect(semanticNode).not.toHaveProperty("metadata");
    expect(semanticNode).not.toHaveProperty("x");
    expect(semanticEdge?.relationType).toBe("related");
    expect(semanticEdge).not.toHaveProperty("layout");

    // Project scopes cannot be bypassed by the raw desktop sync endpoint or gateway operation.
    const restricted=await conns.createConnection({name:"Fixture project-restricted",category:"agent",hostId:"custom-agent",method:"api",profile:"full_workspace",allowedProjectIds:[projectId]});
    const forbiddenPull=await pull(new Request(base+"/api/cloud-sync?since=0",{headers:{Authorization:"Bearer "+restricted.accessToken}}));
    expect(forbiddenPull.status).toBe(403);
    await upload(restricted.accessToken,[{entityType:"memory",entityId:"fixture-unauthorized",projectId,baseVersion:0,payload:{title:"blocked"}}],403);
    await rest(restricted.accessToken,"sync.pull",{sinceSeq:0},403);
    expect((await rest<Project>(restricted.accessToken,"project.get",{projectId})).id).toBe(projectId);
  });

  it("serializes workspace writers before allocating the feed sequence", async () => {
    const seqBefore=(await new WorkspaceStore({mode:"postgres",filePath:null}).getSyncState(0,{headOnly:true})).currentSeq;
    const marker=randomBytes(6).toString("hex");
    let entered!:()=>void;
    let release!:()=>void;
    const ready=new Promise<void>(r=>entered=r);
    const hold=new Promise<void>(r=>release=r);
    let secondEntered=false;
    const first=pgWorkspaceTransaction(async client=>{
      const row=await pgCommitEntityTx(client,{entityType:"memory",entityId:"fixture_first_"+marker,projectId:null,op:"upsert",version:1,payload:{id:"fixture_first_"+marker,title:"Synthetic transaction A",content:"First transaction"}});
      entered();
      await hold;
      return row.seq;
    });
    try {
      await ready;
      const second=pgWorkspaceTransaction(async client=>{
        secondEntered=true;
        const row=await pgCommitEntityTx(client,{entityType:"memory",entityId:"fixture_second_"+marker,projectId:null,op:"upsert",version:1,payload:{id:"fixture_second_"+marker,title:"Synthetic transaction B",content:"Second transaction"}});
        return row.seq;
      });
      // Read the committed feed while the first write is uncommitted. The second writer
      // must not be able to allocate and commit a higher sequence ahead of the first.
      await new Promise(r=>setTimeout(r,25));
      expect(secondEntered).toBe(false);
      const head=(await new WorkspaceStore({mode:"postgres",filePath:null}).getSyncState(0,{headOnly:true})).currentSeq;
      expect(head).toBe(seqBefore);
      release();
      const [a,b]=await Promise.all([first,second]);
      expect(a).toBeLessThan(b);
      const changes=(await new WorkspaceStore({mode:"postgres",filePath:null}).getSyncState(seqBefore,{limit:200})).changes;
      expect(changes.map(c=>c.seq)).toContain(a);
      expect(changes.map(c=>c.seq)).toContain(b);
    } finally { release(); await first; }
  });
  it("accepts a realistic 10.9 MB native document and reassembles its exact immutable compressed change across bounded HTTP responses",async()=>{
    const store=new WorkspaceStore({mode:"postgres",filePath:null});resetWorkspaceStoreForTests(store);
    const conns=new ConnectionsStore({mode:"postgres",filePath:null});resetConnectionsStoreForTests(conns);
    const grant=(await conns.createConnection({name:"Large native desktop",category:"desktop",hostId:"unrift-desktop",method:"oauth",profile:"full_workspace"})).accessToken;
    const project=await rest<Project>(grant,"project.create",{name:"Big record fixture"});
    const get=(query:string)=>pull(new Request(base+"/api/cloud-sync?"+query,{headers:{authorization:"Bearer "+grant}}));
    const head=await (await get("headOnly=1")).json();expect(head.transport.protocolVersion).toBe(4);
    const since=head.sync.currentSeq,id="big-synthetic-"+randomBytes(4).toString("hex");
    const noise=randomBytes(2_710_000).toString("base64"),text=noise+"x".repeat(10_931_673-noise.length);
    const original={protocolVersion:3,deviceId:"large-fixture",changes:[{entityType:"document",entityId:id,projectId:project.id,clientMutationId:id+"-v1",baseVersion:0,payload:{title:"Synthetic large document",content:text}}]};
    const packed={encoding:"gzip-base64",data:gzipSync(JSON.stringify(original),{level:5}).toString("base64")};
    const wire=Buffer.byteLength(JSON.stringify(packed));expect(wire).toBeGreaterThan(3*1024*1024);expect(wire).toBeLessThan(4*1024*1024);
    const post=()=>push(request("/api/cloud-sync",packed,grant));
    const result=await (await post()).json();expect(result.accepted,result.error).toBe(1);
    const duplicate=await (await post()).json();expect(duplicate.skippedDuplicate).toBe(1);expect(duplicate.currentSeq).toBe(result.currentSeq);
    const firstResp=await get("since="+since+"&limit=50&encoding=gzip-base64"),firstText=await firstResp.text();expect(firstResp.status).toBe(200);expect(Buffer.byteLength(firstText)).toBeLessThan(4*1024*1024);
    const first=JSON.parse(firstText);expect(first.encoding).toBe("gzip-base64-chunk");expect(first.parts).toBeGreaterThan(1);expect(first.meta.sync.nextSeq).toBe(first.seq);
    const blobs=[Buffer.from(first.data,"base64")];
    await push(request("/api/cloud-sync",{changes:[{entityType:"document",entityId:id+"tail",projectId:project.id,baseVersion:0,payload:{title:"Follow-on",content:"After the original immutable change"}}]},grant));
    const prefix="since="+since+"&limit=1&encoding=gzip-base64&chunkSeq="+first.seq+"&chunkHash=";
    expect((await get(prefix+"0".repeat(64)+"&chunkPart=1")).status).toBe(409);
    for(let i=1;i<first.parts;i++){
      const part=await(await get(prefix+first.sha256+"&chunkPart="+i)).json();expect(part.part).toBe(i);expect(part.sha256).toBe(first.sha256);expect(part.meta).toBeUndefined();blobs.push(Buffer.from(part.data,"base64"));
    }
    const zipped=Buffer.concat(blobs);expect(zipped.length).toBe(first.compressedBytes);expect(createHash("sha256").update(zipped).digest("hex")).toBe(first.sha256);
    const raw=gunzipSync(zipped);expect(raw.length).toBe(first.uncompressedBytes);
    const doc=JSON.parse(raw.toString("utf8"));expect(doc.seq).toBe(first.seq);expect(doc.payload.content===text).toBe(true);expect(doc.payload.versions[0].content===text).toBe(true);
    const later=await(await get("since="+first.seq+"&encoding=gzip-base64")).json();expect(later.encoding).toBe("gzip-base64");
    expect(JSON.parse(gunzipSync(Buffer.from(later.data,"base64")).toString()).sync.changes[0].entityId).toBe(id+"tail");
  },60000);

});
