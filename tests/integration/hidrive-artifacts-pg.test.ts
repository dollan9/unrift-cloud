import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {Pool} from "pg";
import {createHash} from "node:crypto";
import {pgQuery,closePgPoolForTests} from "@/lib/storage/pg";
import {pgInsertStoredObject} from "@/lib/storage/pg-sync-repo";
import {WorkspaceStore} from "@/lib/workspace/store";
import {resetWorkspaceStoreForTests} from "@/lib/workspace";
import {ConnectionsStore,resetConnectionsStoreForTests} from "@/lib/connections/store";
import {POST as upload} from "@/app/api/workspace/artifacts/upload/route";
import {GET as download} from "@/app/api/workspace/artifacts/[id]/download/route";
import {lockGrant,unlockGrant} from "@/lib/knowledge-archive/provider";
import {disableArchive} from "@/lib/knowledge-archive/engine";
import {readArchiveQuota} from "@/lib/knowledge-archive/quota";
const mocks=vi.hoisted(()=>({owner:false,legacyReads:0}));
vi.mock("@/lib/auth/current",()=>({getCurrentSession:async()=>mocks.owner?{payload:{sid:"test"}}:null}));
vi.mock("@vercel/blob",()=>({get:async(key:string)=>{if(key!=="legacy/synthetic.bin")throw Error("Unexpected legacy key");mocks.legacyReads++;return {statusCode:200,stream:new Response("legacy bytes").body};}}));
const enabled=process.env.UNRIFT_RECOVERY_PG_TEST==="1",suite=enabled?describe:describe.skip;
if(enabled){const url=new URL(process.env.DATABASE_URL??"");if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/unrift_recovery_test")throw Error("Disposable loopback fixture required.");}
const base="https://synthetic.invalid",home="/users/artifactfixture",dir=home+"/UNRIFT/artifacts-v1";
const grant={accessToken:"fixture-access",refreshToken:"fixture-refresh",alias:"artifactfixture",accountId:"fixture",scope:"admin,rw",tokenType:"Bearer",updatedAt:Date.now(),accessTokenExpiresAt:Date.now()+3600_000};
const digest=(a:string|Buffer)=>createHash("sha256").update(a).digest("hex");
suite("explicit private HiDrive artifacts, actual HTTP routes and disposable PostgreSQL",()=>{
 beforeAll(async()=>{const u=new URL(process.env.DATABASE_URL!);const p=new Pool({connectionString:u.href});try{await p.query("CREATE DATABASE unrift_artifact_fixture");}finally{await p.end();}u.pathname="/unrift_artifact_fixture";vi.stubEnv("DATABASE_URL",u.href);});
 afterAll(async()=>{resetConnectionsStoreForTests();resetWorkspaceStoreForTests();await closePgPoolForTests();vi.unstubAllEnvs();vi.unstubAllGlobals();});
 it("enforces project permissions, atomic verified publication, immutable retries, account pinning, revoke, quota refresh and legacy reads",async()=>{
  vi.stubEnv("HIDRIVE_TOKEN_KEY","artifact synthetic token encryption");vi.stubEnv("BLOB_READ_WRITE_TOKEN","legacy-read-fixture-only");vi.stubEnv("HIDRIVE_CLIENT_ID","fixture-client");vi.stubEnv("HIDRIVE_CLIENT_SECRET","fixture-secret");vi.stubEnv("HIDRIVE_TOKEN_URL","https://fixture-auth.invalid/token");
  const remote=new Map<string,Buffer>(),dirs=new Set([home,home+"/UNRIFT"]),events:string[]=[];let account="fixture-home-id",corrupt=false,refreshes=0,killOnUpload=false;
  vi.stubGlobal("fetch",async(i:URL|string,opts:RequestInit={})=>{
   const u=new URL(i),method=opts.method??"GET";
   if(u.origin==="https://fixture-auth.invalid"){refreshes++;return Response.json({access_token:"new-fixture-access",refresh_token:"new-fixture-refresh",expires_in:3600,scope:"admin,rw"});}
   expect(u.origin).toBe("https://api.hidrive.strato.com");expect(["Bearer fixture-access","Bearer new-fixture-access"]).toContain(new Headers(opts.headers).get("authorization"));expect(opts.redirect).toBe("error");
   const endpoint=u.pathname.replace("/2.1/",""),path=u.searchParams.get("path")??(u.searchParams.get("dir")+"/"+u.searchParams.get("name"));events.push(method+" "+endpoint+" "+path);
   if(endpoint==="zone")return Response.json([{name:"root",quota:100,used:10,available:90}]);
   if(endpoint==="user/me")return Response.json({alias:grant.alias,home:"root"+home,home_id:account});
   if(!path.startsWith(home))throw Error("No unrelated paths permitted");
   if(endpoint==="meta"){if(dirs.has(path))return Response.json({type:"dir",path,id:path===home?account:path,writable:true});if(remote.has(path))return Response.json({type:"file",path,id:path,size:remote.get(path)!.length});return Response.json({}, {status:404});}
   if(endpoint==="dir"&&method==="POST"){dirs.add(path);return Response.json({}, {status:201});}
   if(endpoint==="dir"&&method==="GET"){const names=[...remote.keys()].filter(k=>k.startsWith(path+"/"));return Response.json({path,nmembers:names.length,members:names.slice(0,1).map(p=>({path:p,name:p.split("/").pop(),type:"file"}))});}
   if(endpoint==="file"&&method==="POST"){if(remote.has(path))return Response.json({}, {status:409});const bytes=Buffer.from(opts.body as Uint8Array);remote.set(path,bytes);if(killOnUpload&&path.endsWith(".bin")){killOnUpload=false;await disableArchive();}return Response.json({}, {status:201});}
   if(endpoint==="file"&&method==="GET"){let b=remote.get(path);if(!b)return Response.json({}, {status:404});if(corrupt&&path.endsWith(".bin")){b=Buffer.from(b);b[0]!^=255;}return new Response(new Uint8Array(b),{headers:{"content-length":String(b.length)}});}
   throw Error("Unexpected provider operation");
  });
  const store=new WorkspaceStore({mode:"postgres",filePath:null}),c=new ConnectionsStore({mode:"postgres",filePath:null});resetWorkspaceStoreForTests(store);resetConnectionsStoreForTests(c);
  const a=await store.createProject({name:"Allowed artifact fixture"}),b=await store.createProject({name:"Separate project"});
  const token=(await c.createConnection({name:"Synthetic project writer",category:"agent",hostId:"custom-agent",method:"api",profile:"full_workspace",allowedProjectIds:[a.id]})).accessToken;
  const other=(await c.createConnection({name:"Other project",category:"agent",hostId:"custom-agent",method:"api",profile:"full_workspace",allowedProjectIds:[b.id]})).accessToken;
  const binary=Buffer.from([0,1,255,245,0,13,10,128,255]),filename="synthetic.bin";
  const up=(t:string,projectId=a.id,bytes=binary,origin=base)=>upload(new Request(base+"/api/workspace/artifacts/upload",{method:"POST",headers:{...(t?{authorization:"Bearer "+t}:{}),"content-type":"application/json",host:"synthetic.invalid",origin},body:JSON.stringify({projectId,filename,contentType:"application/octet-stream",base64:bytes.toString("base64")})}));
  const down=(id:string,t=token)=>download(new Request(base+"/api/workspace/artifacts/"+id+"/download?provider=ignored&key=ignored",{headers:{authorization:"Bearer "+t}}),{params:Promise.resolve({id})});
  expect((await up("")).status).toBe(401);mocks.owner=true;expect((await up("",a.id,binary,"https://outside.invalid")).status).toBe(403);mocks.owner=false;
  expect((await up(other)).status).toBe(403);expect((await up(token)).status).toBe(503);expect(events).toHaveLength(0);expect(mocks.legacyReads).toBe(0);
  await pgQuery("INSERT INTO knowledge_archive_state(workspace_id,archive_id,enabled,account_ref,remote_dir,encrypted_grant) VALUES('ws_default','synthetic-archive',true,'fixture-home-id',$1,$2)",[home+"/UNRIFT/ai-knowledge-archive-v1",lockGrant(grant)]);
  // Do not adopt a nonempty directory with an unrelated owner or files.
  dirs.add(dir);remote.set(dir+"/unrelated",Buffer.from("do not modify"));expect((await up(token)).status).toBe(502);expect(remote.size).toBe(1);remote.clear();
  corrupt=true;expect((await up(token)).status).toBe(502);expect((await pgQuery("SELECT count(*)::int AS n FROM stored_objects")).rows[0].n).toBe(0);corrupt=false;
  const first=await up(token),result=await first.json();expect(first.status,result.error).toBe(201);
  const id=result.artifact.id;expect(result.storage).toEqual({provider:"hidrive",sha256:digest(binary),sizeBytes:binary.length});expect(result.artifact.pathOrUrl).toBe("/api/workspace/artifacts/"+id+"/download");
  expect(JSON.stringify(result)).not.toMatch(/users\/|fixture-refresh|fixture-access|objectKey/);
  const retry=await(await up(token)).json();expect(retry.artifact.id).toBe(id);expect(remote.size).toBe(3);
  expect((await pgQuery("SELECT count(*)::int AS n FROM sync_changes WHERE entity_type='artifact' AND entity_id=$1",[id])).rows[0].n).toBe(1);
  const manifest=JSON.parse(remote.get(dir+"/"+id+".json")!.toString());expect(manifest).toMatchObject({projectId:a.id,name:filename,sha256:digest(binary),sizeBytes:binary.length});
  const calls=events.length;expect((await down(id,other)).status).toBe(404);expect(events.length).toBe(calls);
  const got=await down(id);expect(got.status).toBe(200);expect(Buffer.from(await got.arrayBuffer()).equals(binary)).toBe(true);
  corrupt=true;expect((await down(id)).status).toBe(502);corrupt=false;
  account="wrong-account";expect((await down(id)).status).toBe(503);account="fixture-home-id";
  // A busy writer must not race or invalidate the archive worker's grant.
  await pgQuery("UPDATE knowledge_archive_state SET lease_id='synthetic-other-worker',lease_until=now()+interval '60 seconds'");
  expect((await up(token)).status).toBe(503);await pgQuery("UPDATE knowledge_archive_state SET lease_id=NULL,lease_until=NULL");
  const expired={...grant,accessTokenExpiresAt:0};await pgQuery("UPDATE knowledge_archive_state SET encrypted_grant=$1",[lockGrant(expired)]);
  expect((await readArchiveQuota(expired,null)).quota?.totalBytes).toBe(100);expect(refreshes).toBe(1);
  expect(unlockGrant((await pgQuery("SELECT encrypted_grant FROM knowledge_archive_state")).rows[0].encrypted_grant).refreshToken).toBe("new-fixture-refresh");
  // An owner revocation while a provider write is in flight cannot publish metadata or return success.
  killOnUpload=true;expect((await up(token,a.id,Buffer.from("revoked specimen"))).status).toBe(503);expect((await pgQuery("SELECT count(*)::int AS n FROM stored_objects")).rows[0].n).toBe(1);
  const idleCalls=events.length;expect((await down(id)).status).toBe(503);expect(events.length).toBe(idleCalls);
  // An explicitly recorded legacy object remains accessible through the exact same auth boundary; no migration/deletion.
  const legacy=await store.registerArtifact({id:"art_legacy_fixture",projectId:a.id,name:"legacy.bin",location:"cloud",pathOrUrl:"/api/workspace/artifacts/art_legacy_fixture/download",sizeBytes:12,checksum:digest("legacy bytes")});
  await pgInsertStoredObject({id:legacy.id,projectId:a.id,storageProvider:"vercel-blob",objectKey:"legacy/synthetic.bin",filename:"legacy.bin",mimeType:"application/octet-stream",sizeBytes:12,sha256:digest("legacy bytes")});
  expect((await down(legacy.id,other)).status).toBe(404);expect(mocks.legacyReads).toBe(0);
  expect(await(await down(legacy.id)).text()).toBe("legacy bytes");expect(mocks.legacyReads).toBe(1);expect(events.length).toBe(idleCalls);
 });
});
