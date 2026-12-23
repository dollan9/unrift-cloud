import {describe,it,expect} from "vitest";
import {mkdtemp,writeFile,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {Pool} from "pg";
import {share,sha,stable,FORMAT,type Source,type Entry} from "@/lib/knowledge-archive/contract";

const enabled=process.env.UNRIFT_RECOVERY_PG_TEST==="1";
if(enabled){
  const u=new URL(process.env.DATABASE_URL??"");
  if(!["localhost","127.0.0.1"].includes(u.hostname)||u.pathname!=="/unrift_recovery_test")
    throw Error("Disposable recovery fixture database required.");
}

describe.skipIf(!enabled)("v1/v2 immutable chain and clean staging recovery",()=>{
 it("restores approved nested payloads, rejects bad identity/unsafe payload, rejects overwrites",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"unrift-v2-reader-"));
  const source=new URL(process.env.DATABASE_URL!);
  const admin=new Pool({connectionString:source.href});
  const databases=["unrift_archive_restore_v2","unrift_archive_restore_v2_invalid"];
  const project="prj-fixture", archiveId="fixture-v2", workspace="ws_default";
  const record=(kind:string,id:string,payload:Record<string,unknown>,version=1):Entry=>{
    const row:Source={kind,id,project,version,payload,deleted:false};
    const shareResult=share(row);
    expect(shareResult.record,kind).toBeDefined();
    return shareResult.record!;
  };
  const docText="current 🌌\0\ud800 ".repeat(1200), earlier="earlier safe text";
  const v1:Entry={kind:"project",id:project,project,version:1,op:"upsert",data:{name:"Original fixture",description:"legacy"}};
  const legacyOnly:Entry={kind:"document",id:"legacy-only",project,version:1,op:"upsert",data:{title:"Old projection",content:"Old only",scope:"project"}};
  const v2=[
    record("project",project,{name:"Approved fixture",description:"current",repoRefs:[{url:"https://example.invalid/repo",provider:"github",defaultBranch:"main"}],requirements:["fixture requirement"]},2),
    record("document","doc-fixture",{scope:"project",title:"Versioned fixture",content:docText,currentVersion:2,versions:[
      {version:1,content:earlier,checksum:sha(earlier),summary:"Initial",updatedAt:"2026-01-01T00:00:00Z",updatedBy:"fixture",shared:true},
      {version:2,content:docText,checksum:sha(docText),summary:"Current",updatedAt:"2026-01-02T00:00:00Z",updatedBy:"fixture"}]},3),
    record("database","db-fixture",{name:"Structured fixture",properties:[{id:"p1",name:"Value",type:"text"}],views:[{id:"v1",name:"Table",type:"table"}],records:[{id:"r1",values:{p1:"allowed value"},createdAt:"2026-01-01T00:00:00Z"}]}),
    record("artifact","art-fixture",{name:"Fixture screenshot",kind:"screenshot",location:"cloud",pathOrUrl:"/api/workspace/artifacts/art-fixture/download",checksum:"a".repeat(64),sizeBytes:12,mimeType:"image/png"}),
    record("task","tsk-fixture",{title:"Fixture task",status:"done",evidence:[{id:"e1",summary:"Verification passed",passed:true,recordedBy:"fixture",recordedAt:"2026-01-01T00:00:00Z",artifactIds:["art-fixture"]}],claim:{leaseToken:"never archive"}}),
    record("project_link","link-fixture",{sourceProjectId:project,targetProjectId:project,relationType:"related"}),
    record("relationship","rel-fixture",{sourceId:"doc-fixture",targetId:"tsk-fixture",relationType:"supports"}),
    record("action","action-fixture",{name:"Approved completed action",status:"done"}),
    record("native_knowledge_item","native-knowledge-fixture",{id:"native-knowledge-fixture",project_id:project,kind:"concept",title:"Knowledge fixture",content:"Approved",summary:"Summary",
       tags_json:"[]",source_type:"manual",source_ref:"fixture",provenance_json:"{}",verification_tier:"verified",confidence:0.8,status:"active",metadata_json:"{}",created_by:"fixture",
       created_at:"2026-01-01T00:00:00Z",updated_at:"2026-01-01T00:00:00Z",deleted_at:null,deleted_by:null,current_version:5}),
    record("native_knowledge_version","native-version-fixture",{id:"native-version-fixture",project_id:project,knowledge_id:"native-knowledge-fixture",native_version:5,title:"Version fixture",content:"Historical approved content",summary:"Summary",
      tags_json:"[]",source_type:"manual",source_ref:"fixture",provenance_json:"{}",verification_tier:"verified",confidence:0.8,status:"active",metadata_json:"{}",content_hash:"a".repeat(64),change_reason:"approved",created_by:"fixture",created_at:"2026-01-01T00:00:00Z"},17)
  ];
  try{
    await writeFile(join(dir,"archive-identity.json"),stable({format:FORMAT,workspace,archiveId,account:"fixture-only"}));
    let previous:string|null=null;
    const segment=async(index:number,kind:string,seq:number,records:Entry[],generationComplete?:number)=>{
      const body=stable({format:FORMAT,workspace,archiveId,index,previous,kind,seq,records,...(generationComplete!==undefined?{generationComplete}: {})}),digest=sha(body);
      const key=String(index).padStart(12,"0")+".json";
      await writeFile(join(dir,"segment-"+key),body);
      await writeFile(join(dir,"receipt-"+key),stable({format:FORMAT,index,digest}));
      previous=digest;return digest;
    };
    await segment(1,"snapshot",1,[v1,legacyOnly]);
    const v1Head=await segment(2,"seal",1,[]);
    const mixedHead=await segment(3,"delta",2,v2);
    const v2Head=await segment(4,"delta",2,[],2);
    const replay=(idx:number,head:string,out:string)=>spawnSync(process.execPath,["scripts/restore-knowledge-archive.mjs",dir,out,String(idx),head],{encoding:"utf8",timeout:20000});
    const oldOut=join(dir,"old.json");
    expect(replay(2,v1Head,oldOut).status).toBe(0);
    expect(JSON.parse(await readFile(oldOut,"utf8")).records).toEqual([v1,legacyOnly]);
    const mixed=join(dir,"mixed.json");expect(replay(3,mixedHead,mixed).status).toBe(0);
    expect(JSON.parse(await readFile(mixed,"utf8")).records).toContainEqual(legacyOnly);
    const out=join(dir,"new.json");
    expect(replay(4,v2Head,out).status).toBe(0);
    expect(JSON.parse(await readFile(out,"utf8")).records).toEqual(v2);
    expect(replay(4,"0".repeat(64),join(dir,"wrong.json")).status).not.toBe(0);
    expect(replay(4,v2Head,out).status).not.toBe(0);
    for(const db of databases)await admin.query("CREATE DATABASE "+db);
    const restore=(db:string,idx:number,head:string)=>{
      const url=new URL(source);url.pathname="/"+db;
      return spawnSync(process.execPath,["scripts/restore-knowledge-staging.mjs",dir,String(idx),head],{
        encoding:"utf8",timeout:25000,env:{...process.env,DATABASE_URL:url.href,POSTGRES_URL:""}
      });
    };
    const result=restore(databases[0]!,4,v2Head);
    expect(result.status,result.stderr).toBe(0);
    const dest=new URL(source);dest.pathname="/"+databases[0];
    const client=new Pool({connectionString:dest.href});
    try{
      const data=(await client.query("SELECT entity_type,entity_id,version,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE entity_type<>'channel'")).rows;
      expect(data).toHaveLength(v2.length);
      const payload=(id:string)=>data.find(r=>r.entity_id===id)!.payload;
      expect(payload("doc-fixture").content).toBe(docText);
      expect(payload("doc-fixture").versions.map((v:{content:string})=>v.content)).toEqual([earlier,docText]);
      expect(payload("db-fixture").records[0].values).toEqual({p1:"allowed value"});
      expect(payload(project).repoRefs[0].url).toBe("https://example.invalid/repo");
      expect(payload("art-fixture").pathOrUrl).toBe("/api/workspace/artifacts/art-fixture/download");
      expect(payload("tsk-fixture").claim).toBeNull();
      expect(payload("tsk-fixture").evidence[0].summary).toBe("Verification passed");
      expect(payload("native-version-fixture")).toMatchObject({native_version:5,version:17,project_id:project,knowledge_id:"native-knowledge-fixture"});
      expect(restore(databases[0]!,4,v2Head).status).not.toBe(0);
    }finally{await client.end();}
    const badId=await segment(5,"delta",3,[{...v2[1]!,version:4,data:{...v2[1]!.data,id:"wrong-id"}}]);
    expect(replay(5,badId,join(dir,"bad-id.json")).status).not.toBe(0);
    previous=v2Head;
    const badSecret=await segment(5,"delta",3,[{...v2[1]!,version:4,data:{...v2[1]!.data,credential:"unexpected"}}]);
    expect(restore(databases[1]!,5,badSecret).status).not.toBe(0);
    previous=v2Head;
    const duplicateMarker=await segment(5,"delta",3,[],2);
    expect(replay(5,duplicateMarker,join(dir,"bad-marker.json")).status).not.toBe(0);
    previous=v2Head;
    const legacyAfter=await segment(5,"delta",3,[legacyOnly]);
    expect(replay(5,legacyAfter,join(dir,"bad-legacy.json")).status).not.toBe(0);
    const invalid=new URL(source);invalid.pathname="/"+databases[1];
    const untouched=new Pool({connectionString:invalid.href});
    try{expect((await untouched.query("SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n).toBe(0);}finally{await untouched.end();}
  }finally{await admin.end();await rm(dir,{recursive:true,force:true});}
 },90000);
});
