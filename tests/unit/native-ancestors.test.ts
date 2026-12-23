import {describe,it,expect,vi} from "vitest";
import type {PoolClient} from "pg";
import {nativeSchema} from "@/lib/storage/native-recovery";
import {share,type Source} from "@/lib/knowledge-archive/contract";
import {affectedNativeChildren,nativeAncestorsEligible,nativeParentRefs} from "@/lib/knowledge-archive/native-ancestors";
const row=(kind:string,id:string,project:string|null=null,overrides:Record<string,unknown>={}):Source=>{
 const schema=nativeSchema(kind);
 const payload:Record<string,unknown>={};
 for(const c of schema?.columns??[]){
   payload[c.name==="version"?"native_version":c.name]=c.nullable?null:c.type==="TEXT"?(c.name.endsWith("_json")?"{}":"fixture"):1;
 }
 if(schema)payload[schema.key]=id;
 if(Object.hasOwn(payload,"project_id"))payload.project_id=project;
 return {kind,id,project,version:1,deleted:false,payload:{...payload,id,...overrides}};
};
const core=(id:string,parent:string|null=null,overrides:Record<string,unknown>={})=>row("native_core_system",id,null,{parent_system_id:parent,...overrides});
function mock(rows:Source[]){
 const query=vi.fn(async(_sql:string,params:unknown[])=>({rows:rows.filter(r=>r.kind===params[1]&&r.id===params[2])}));
 return {tx:{query} as unknown as PoolClient,query};
}
describe("native ancestor visibility",()=>{
 it("extracts only declared relations and inherited project, rejecting wrong scope or malformed required FKs",()=>{
   expect(nativeParentRefs("native_plan_step",{project_id:"p",plan_id:"plan",unknown:"x"},"p")).toEqual([{kind:"project",id:"p"},{kind:"native_plan",id:"plan"}]);
   expect(nativeParentRefs("native_knowledge_version",{knowledge_id:"k"},"p")).toEqual([{kind:"native_knowledge_item",id:"k"},{kind:"project",id:"p"}]);
   expect(nativeParentRefs("native_core_system",{parent_system_id:null},null)).toEqual([]);
   expect(nativeParentRefs("native_plan_step",{project_id:"p",plan_id:null},"p")).toBeNull();
   expect(nativeParentRefs("native_plan_step",{project_id:"p",plan_id:"plan"},"other")).toBeNull();
 });
 it("checks shareability through recursive core systems, denying missing, deleted, private, secret and cyclic parents",async()=>{
   const base=core("root"),middle=core("middle","root"),leaf=core("leaf","middle");
   for(const r of [base,middle,leaf])expect(share(r).record).toBeDefined();
   expect(await nativeAncestorsEligible(mock([base,middle]).tx,leaf)).toBe(true);
   expect(await nativeAncestorsEligible(mock([middle]).tx,leaf)).toBe(false);
   expect(await nativeAncestorsEligible(mock([{...base,deleted:true},middle]).tx,leaf)).toBe(false);
   expect(await nativeAncestorsEligible(mock([core("root",null,{localOnly:true}),middle]).tx,leaf)).toBe(false);
   expect(await nativeAncestorsEligible(mock([core("root",null,{purpose:"password=fixture-secret"}),middle]).tx,leaf)).toBe(false);
   expect(await nativeAncestorsEligible(mock([core("root","middle"),middle]).tx,leaf)).toBe(false);
   expect(await nativeAncestorsEligible(mock([core("leaf","leaf")]).tx,core("leaf","leaf"))).toBe(false);
 });
 it("inherits parent project and denies mismatches even when both projects are public",async()=>{
   const plan=row("native_plan","plan","p"),step=row("native_plan_step","step","p",{plan_id:"plan"});
   const p=row("project","p","p",{name:"Public project"}),other=row("project","other","other",{name:"Other"});
   expect(share(plan).record).toBeDefined();expect(share(step).record).toBeDefined();
   expect(await nativeAncestorsEligible(mock([p,plan]).tx,step)).toBe(true);
   expect(await nativeAncestorsEligible(mock([p,other,row("native_plan","plan","other")]).tx,step)).toBe(false);
   expect(await nativeAncestorsEligible(mock([{...p,payload:{...p.payload,localOnly:true}},plan]).tx,step)).toBe(false);
 });
 it("pages only matching-schema dependents by typed key with all relation names parameterized",async()=>{
   const rows=Array.from({length:101},(_,i)=>({kind:"native_core_system",id:"sys-"+String(i).padStart(3,"0"),project:null,version:1,deleted:false}));
   const query=vi.fn(async()=>({rows}));
   const tx={query} as unknown as PoolClient;
   const page=await affectedNativeChildren(tx,{kind:"native_core_system",id:"root"});
   expect(page.rows).toHaveLength(100);
   expect(page.next).toEqual({kind:"native_core_system",id:"sys-099"});
   const [sql,args]=(query.mock.calls as unknown as [string,unknown[]][])[0]!;
   expect(sql).not.toContain("root");
   expect(JSON.parse(String(args[1]))).toEqual([{kind:"native_core_system",column:"parent_system_id"},{kind:"native_core_knowledge",column:"system_id"}]);
   expect(args.slice(2)).toEqual(["","",[],"root",101]);
 });
});

const pgFixture=process.env.UNRIFT_RECOVERY_PG_TEST==="1";
if(pgFixture){
 const u=new URL(process.env.DATABASE_URL??"");
 if(!["localhost","127.0.0.1"].includes(u.hostname)||u.pathname!=="/unrift_recovery_test")throw Error("Disposable loopback test database required.");
}
(pgFixture?it:it.skip)("queries and pages actual canonical parent/child relations on disposable PostgreSQL",async()=>{
 const {pgWorkspaceTransaction,closePgPoolForTests}=await import("@/lib/storage/pg");
 const {pgCommitEntityTx}=await import("@/lib/storage/pg-sync-repo");
 try{
   await pgWorkspaceTransaction(async tx=>{
     const root=core("ancestor-fixture-root");
     const children=Array.from({length:101},(_,i)=>core("ancestor-fixture-child-"+String(i).padStart(3,"0"),root.id));
     for(const r of [root,...children]){
       await pgCommitEntityTx(tx,{workspaceId:"ws_default",entityType:r.kind,entityId:r.id,projectId:r.project,version:r.version,payload:r.payload,op:"upsert",deviceId:"synthetic-parent-fixture"});
     }
     expect(await nativeAncestorsEligible(tx,children[0]!)).toBe(true);
     const first=await affectedNativeChildren(tx,root);
     expect(first.rows).toHaveLength(100);expect(first.next).not.toBeNull();
     const final=await affectedNativeChildren(tx,root,first.next!);
     expect(final.rows.map(x=>x.id)).toEqual([children.at(-1)!.id]);expect(final.next).toBeNull();
     await pgCommitEntityTx(tx,{workspaceId:"ws_default",entityType:root.kind,entityId:root.id,projectId:null,version:2,payload:{...root.payload,localOnly:true},op:"upsert",deviceId:"synthetic-parent-fixture"});
     expect(await nativeAncestorsEligible(tx,children[0]!)).toBe(false);
     expect((await affectedNativeChildren(tx,root)).rows).toHaveLength(100);
   });
 } finally {await closePgPoolForTests();}
},30000);
