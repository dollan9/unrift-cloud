import {describe,it,expect,afterAll} from "vitest";
import {randomUUID} from "node:crypto";
import {NATIVE_SCHEMA,NATIVE_KINDS,projectNative,parentNativeKind} from "@/lib/storage/native-recovery";
import {ConnectionsStore,resetConnectionsStoreForTests} from "@/lib/connections/store";
import {WorkspaceStore} from "@/lib/workspace/store";
import {resetWorkspaceStoreForTests} from "@/lib/workspace";
import {pgQuery,closePgPoolForTests} from "@/lib/storage/pg";
import {POST as push,GET as pull} from "@/app/api/cloud-sync/route";
import {POST as execute} from "@/app/api/gateway/execute/route";
const enabled=process.env.UNRIFT_RECOVERY_PG_TEST==="1";
if(enabled){
 const dsn=new URL(process.env.DATABASE_URL??"");if(!["127.0.0.1","localhost"].includes(dsn.hostname)||dsn.pathname!=="/unrift_recovery_test")throw Error("Disposable loopback fixture only.");
}
const suite=enabled?describe:describe.skip;
const base="https://unrift-test.invalid";
function payload(kind:string,id:string,override:Record<string,unknown>={}){
 const schema=NATIVE_SCHEMA[kind];if(!schema)throw Error("fixture schema absent");
 return {...Object.fromEntries(schema.columns.map(c=>[c.name==="version"?"native_version":c.name,c.nullable?null:c.type==="TEXT"?(c.name.endsWith("_json")?"{}":"fixture"):1])),id,[schema.key]:id,...override};
}
suite("Typed native Cloud broker (disposable PostgreSQL)",()=>{
 afterAll(async()=>{resetConnectionsStoreForTests();resetWorkspaceStoreForTests();await closePgPoolForTests();});
 it("preserves native versions, enforces scope and ancestors, rejects secret keys, and searches shared records",async()=>{
  const store=new WorkspaceStore({mode:"postgres",filePath:null});resetWorkspaceStoreForTests(store);
  const conns=new ConnectionsStore({mode:"postgres",filePath:null});resetConnectionsStoreForTests(conns);
  const conn=await conns.createConnection({name:"Native fixture",category:"desktop",hostId:"unrift-desktop",method:"oauth",profile:"full_workspace"});
  const req=(url:string,body:unknown,token=conn.accessToken)=>new Request(base+url,{method:"POST",headers:{host:"unrift-test.invalid","Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(body)});
  const create=await execute(req("/api/gateway/execute",{op:"project.create",args:{name:"Native recovery fixture"}}));
  expect(create.status).toBe(200);
  const created=await create.json();
  const project=(created.result??created.data??created).id;
  expect(project).toBeTruthy();
  const id="native-"+randomUUID(),history=id+"-history";
  const kind="native_knowledge_item",versionKind="native_knowledge_version";
  const original=payload(kind,id,{project_id:project,title:"Synthetic quartz workspace",content:"Recovery text 🌌",current_version:7});
  const revision=payload(versionKind,history,{project_id:project,knowledge_id:id,native_version:7,title:"Synthetic revision",content:"Recovery text 🌌"});
  const start=Number((await pgQuery("SELECT sync_seq FROM workspaces WHERE id='ws_default'")).rows[0].sync_seq);
  const body=(entityType:string,entityId:string,p:Record<string,unknown>,baseVersion=0)=>({entityType,entityId,projectId:project,op:"upsert",baseVersion,clientMutationId:randomUUID(),payload:p});
  const post=async(changes:unknown[],status=200,token=conn.accessToken)=>{const r=await push(req("/api/cloud-sync",{deviceId:"native-fixture",changes},token));expect(r.status,JSON.stringify(await r.clone().json())).toBe(status);return r.json();};
  await post([body(versionKind,history,revision)],409);
  expect((await post([body(kind,id,original),body(versionKind,history,revision)])).accepted).toBe(2);
  const pinned=await pgQuery("SELECT payload FROM workspace_entities WHERE entity_type=$1 AND entity_id=$2",[versionKind,history]);
  expect(pinned.rows[0].payload.native_version).toBe(7);expect(pinned.rows[0].payload.version).toBe(1);
  expect((await post([body(versionKind,history,revision,1)])).skippedDuplicate).toBe(1);
  await post([body(versionKind,history,{...revision,content:"mutated immutable"},1)],403);
  for(const unsafe of [{...original,unexpected:"x"},{...original,metadata_json:JSON.stringify({nested:{access_token:"fixture"}})},{...original,metadata_json:JSON.stringify({children:[{scope:"private"}]})},{...original,source_ref:"/home/example/private.txt"},{...original,id:"different"}]){
    await post([body(kind,id,unsafe,1)],400);
  }
  const resp=await pull(new Request(base+"/api/cloud-sync?since="+start,{headers:{Authorization:"Bearer "+conn.accessToken}}));
  expect(resp.status).toBe(200);const feed=(await resp.json()).sync.changes;expect(feed.find((x:{entityId:string})=>x.entityId===history).payload.native_version).toBe(7);
  const found=await store.search("quartz",{types:[kind]});expect(found.some(x=>x.id===id)).toBe(true);
  const restricted=await conns.createConnection({name:"Restricted fixture",category:"web",hostId:"custom",method:"api",profile:"readonly",allowedProjectIds:[]});
  await post([body(kind,id,original,1)],403,restricted.accessToken);
  expect(await store.search("quartz",{types:[kind]},{id:"reader",name:"Reader",role:"viewer",allowedProjectIds:[],scopes:["knowledge:read"]})).toHaveLength(0);
  expect(await store.search("quartz",{types:[kind]},{id:"reader",name:"Reader",role:"viewer",allowedProjectIds:null,scopes:["project:read"]})).toHaveLength(0);
  // Every registered native table/field round-trips through the same broker, including
  // parent PK aliases and independent immutable SQLite revision numbers.
  const tableIds=new Map<string,string>([["projects",project],["knowledge_items",id],["knowledge_versions",history]]);
  const batch=[];
  for(const k of NATIVE_KINDS){
   if(k===kind||k===versionKind)continue;
   const schema=NATIVE_SCHEMA[k]!;
   const rowId=schema.key==="project_id"?project:k+"-"+randomUUID();
   const overrides:Record<string,unknown>={};
   const versionColumn=schema.columns.find(c=>c.name==="version");if(versionColumn)overrides.native_version=versionColumn.type==="TEXT"?"11":11;
   for(const p of schema.parents){
    if(p.table===schema.table){overrides[p.column]=null;continue;}
    const target=tableIds.get(p.table);
    expect(target,`${k}: ${p.table}`).toBeTruthy();overrides[p.column]=target!;
   }
   const scoped=schema.parents.some(p=>p.table==="projects");
   const row=payload(k,rowId,overrides);
   const canonical=projectNative(k,row);expect(canonical,k).not.toBeNull();
   batch.push({...body(k,rowId,row),projectId:scoped?project:null});
   tableIds.set(schema.table,rowId);
  }
  for(const row of batch){try{expect((await post([row])).accepted).toBe(1);}catch(e){throw Error(row.entityType+": "+String(e));}}
  const persisted=await pgQuery("SELECT count(*)::int AS n FROM workspace_entities WHERE entity_type=ANY($1::text[]) AND NOT deleted",[NATIVE_KINDS]);
  expect(persisted.rows[0].n).toBeGreaterThanOrEqual(NATIVE_KINDS.length);
  const autom=payload("native_scheduled_automation",id+"-automation",{project_id:project,enabled:1});
  expect(projectNative("native_scheduled_automation",autom)?.enabled).toBe(0);
 });
});
