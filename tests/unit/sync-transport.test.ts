import {describe,expect,it} from "vitest";
import {randomBytes} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
import {encodePage,readPush,PLAIN,WIRE} from "@/lib/storage/sync-transport";
const req=(obj:unknown)=>new Request("https://synthetic.invalid",{method:"POST",body:JSON.stringify(obj)});
describe("bounded sync transport",()=>{
 it("decodes ordinary, negotiated, malformed and oversized pushes without importing partial data",async()=>{
   const value={changes:[{payload:{title:"Å🌌\u0000"}}]};
   expect(await readPush(req(value))).toEqual(value);
   expect(await readPush(req({encoding:"gzip-base64",data:gzipSync(JSON.stringify(value)).toString("base64")}))).toEqual(value);
   for(const data of ["INVALID_","bad=",Buffer.from("not gzip").toString("base64")])await expect(readPush(req({encoding:"gzip-base64",data}))).rejects.toMatchObject({status:400});
   await expect(readPush(req({encoding:"gzip-base64",data:gzipSync(Buffer.alloc(PLAIN+1,32)).toString("base64")}))).rejects.toMatchObject({status:413});
 });
 it("shortens an over-budget multi-record page without skipping any later sequence",async()=>{
   const changes=[101,104,108].map(seq=>({seq,content:randomBytes(1_100_000).toString("base64")}));
   const payload={ok:true,sync:{currentSeq:108,nextSeq:108,changes,hasMore:false}};
   const out=await encodePage(payload,new URLSearchParams());
   expect(Buffer.byteLength(JSON.stringify(out))).toBeLessThan(WIRE);
   expect(out.encoding).toBe("gzip-base64");
   const s=JSON.parse(gunzipSync(Buffer.from(out.data,"base64")).toString()).sync;
   expect(s.hasMore).toBe(true);expect(s.nextSeq).toBe(s.changes.at(-1).seq);expect(s.changes.map((c:{seq:number})=>c.seq)).toEqual(changes.slice(0,s.changes.length).map(x=>x.seq));
 });
});
