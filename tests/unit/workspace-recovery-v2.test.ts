import {describe,expect,it} from "vitest";
import {KINDS,share,sha,stable,type Source} from "@/lib/knowledge-archive/contract";
const row=(kind:string,payload:Record<string,unknown>,project:string|null="fixture-project"):Source=>({kind,id:"fixture-"+kind,project,version:7,deleted:false,payload});
function project(r:Source){
 const record=share(r).record;
 expect(record).toBeDefined();
 expect(record?.projectionVersion).toBe(2);
 expect(stable(share({...r,payload:record!.data!}).record)).toBe(stable(record));
 return record!.data!;
}
describe("typed workspace recovery projection v2",()=>{
 it("preserves safe project, task evidence and semantic handoff data without local paths or grants",()=>{
  const proj=project(row("project",{name:"Workspace",owner:"Synthetic owner",favorite:true,repoRefs:[
   {url:"https://github.com/example/project",provider:"github",defaultBranch:"main",localPath:"/home/user/source"},
   {url:"/home/user/source",provider:"local"},
   {url:"https://github.com/example/project?token=synthetic-secret",provider:"github"},
   {url:"https://account:synthetic-secret@example.com/repo",provider:"github"}
  ],unknown:{privateToken:"SENTINEL"}}));
  expect(proj).toMatchObject({name:"Workspace",owner:"Synthetic owner",favorite:true,repoRefs:[{url:"https://github.com/example/project",provider:"github",defaultBranch:"main"}]});
  expect(stable(proj)).not.toMatch(/SENTINEL|synthetic-secret|\/home/);
  const task=project(row("task",{title:"Task",humanOwner:"Synthetic owner",acceptanceCriteria:["Does work"],claim:{leaseToken:"SENTINEL"},
    comments:[{body:"SENTINEL"}],history:[{detail:"SENTINEL"}],evidence:[
      {id:"verify",summary:"Verified",recordedAt:"2026-01-01",passed:true,commands:["echo SENTINEL"],artifactIds:["art-1"]},
      {id:"private",summary:"SENTINEL",recordedAt:"2026-01-01",metadata:{visibility:"private"}}
    ]}));
  expect(task).toMatchObject({title:"Task",acceptanceCriteria:["Does work"],evidence:[{id:"verify",summary:"Verified",artifactIds:["art-1"]}]});
  expect(stable(task)).not.toMatch(/SENTINEL|leaseToken|commands/);
  const handoff=project(row("handoff",{completedActions:["Fixed"],modifiedFiles:["src/file.ts","/home/user/file.ts"],repoRefs:["https://github.com/example/project"],knowledgeRefs:["doc"],commandsExecuted:["echo SENTINEL"],requiredPermissions:["admin"]}));
  expect(handoff).toMatchObject({completedActions:["Fixed"],modifiedFiles:["src/file.ts"],repoRefs:["https://github.com/example/project"],knowledgeRefs:["doc"]});
  expect(stable(handoff)).not.toMatch(/SENTINEL|admin|\/home/);
 });
 it("retains current document and explicitly shared verified historical revisions only",()=>{
  const content="☁\0\ud800 current revision",old="Explicit shared prior revision";
  const v=(version:number,content:string,visibility?:string)=>({version,content,checksum:sha(content),updatedBy:"user",updatedAt:"2026-01-01",summary:"Revision",...(visibility?{visibility}:{})});
  const data=project(row("document",{scope:"project",currentVersion:5,content,versions:[
   {content:"SENTINEL_MALFORMED"},v(1,"SENTINEL_UNKNOWN"),v(2,"SENTINEL_PRIVATE","private"),v(3,old,"shared"),{...v(4,"SENTINEL_INVALID","shared"),checksum:"bad"},v(5,content)
  ]}));
  expect(data.content).toBe(content);
  expect(data.versions).toEqual([{version:3,content:old,checksum:sha(old),updatedBy:"user",updatedAt:"2026-01-01",summary:"Revision",shared:true},
    {version:5,checksum:sha(content),updatedBy:"user",updatedAt:"2026-01-01",summary:"Revision"}]);
  expect(stable(data)).not.toContain("SENTINEL");
 });
 it("retains safe artifact, typed database and graph relations, stripping binary blobs and UI state",()=>{
  const art=project(row("artifact",{name:"Report",location:"cloud",kind:"report",pathOrUrl:"/api/workspace/artifacts/art-fixture/download",checksum:"a".repeat(64),sizeBytes:12,mimeType:"application/pdf",binary:"SENTINEL",objectKey:"SENTINEL"}));
  expect(art).toMatchObject({pathOrUrl:"/api/workspace/artifacts/art-fixture/download",sizeBytes:12,checksum:"a".repeat(64)});
  const db=project(row("database",{name:"DB",properties:[{id:"task",name:"Task",type:"text"},{id:"pass",name:"Password",type:"text"}],
    views:[{id:"v",name:"Board",type:"board",unknown:"SENTINEL"}],records:[
      {id:"r",createdAt:"2026-01-01",updatedAt:"2026-01-01",values:{task:"Test",pass:"SENTINEL",unknown:"SENTINEL"}},
      {id:"private",localOnly:true,values:{task:"SENTINEL"}}
    ]}));
  expect(db).toMatchObject({properties:[{id:"task",name:"Task",type:"text"}],records:[{id:"r",values:{task:"Test"}}],views:[{id:"v",name:"Board",type:"board"}]});
  const edge=project(row("graph_edge",{sourceId:"src",targetId:"dst",relationType:"uses",weight:0.5,x:12,metadata:{unknown:"SENTINEL"}}));
  expect(edge).toEqual({sourceId:"src",targetId:"dst",relationType:"uses",weight:0.5});
  expect(stable([art,db,edge])).not.toContain("SENTINEL");
  for(const kind of ["project_link","relationship","action","artifact","database"])expect(KINDS).toContain(kind);
 });
 it("never broadens private data, chats, secrets, or unknown records",()=>{
  for(const kind of ["channel","message","connection","owner_settings","approval","assistant","automation"])expect(share(row(kind,{title:"Protected"})).record).toBeUndefined();
  for(const payload of [{scope:"private"},{localOnly:true},{metadata:{visibility:"private"}},{metadata_json:'{"shared":false}'}]){
    expect(share(row("document",{title:"Private",...payload}))).toMatchObject({withheld:true,reason:"private"});
  }
  expect(share(row("memory",{content:"Unknown"},null))).toMatchObject({withheld:true,reason:"unscoped_memory"});
  expect(share(row("document",{content:"password=synthetic-value"}))).toMatchObject({withheld:true,reason:"secret"});
 });
});
