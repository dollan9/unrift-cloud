import {describe,it,expect,vi} from "vitest";
import {verifiedArchiveBytes} from "@/lib/knowledge-archive/usage";
import type {HiDriveEntry,HiDriveListing} from "@/lib/hidrive/client";
const dir="/users/fixture/UNRIFT/ai-knowledge-archive-v1";
const file=(name:string,size:number):HiDriveEntry=>({name,size,path:`${dir}/${name}`,id:null,type:"file",directory:false,modifiedAt:null,mimeType:null,memberCount:null,readable:true,writable:true});
const entries=[file("archive-identity.json",5),file("segment-000000000001.json",50),file("receipt-000000000001.json",7),file("segment-000000000002.json",300)];
const page=(list:HiDriveEntry[],offset:number,nextOffset:number|null,totalMembers=entries.length):HiDriveListing=>({path:dir,name:"archive",id:null,totalMembers,offset,limit:200,entries:list,nextOffset});
describe("verified archive usage",()=>{
 it("sums only verified immutable objects across pages", async()=>{const list=vi.fn().mockResolvedValueOnce(page(entries.slice(0,2),0,2)).mockResolvedValueOnce(page(entries.slice(2),2,null));expect(await verifiedArchiveBytes({list},dir,1)).toBe(62);expect(list).toHaveBeenNthCalledWith(2,dir,{offset:2,limit:200,sort:"name"});});
 it("returns unknown on missing, duplicate or invalid objects", async()=>{for(const subset of [entries.slice(0,2),[entries[0],entries[0],entries[2]],[{...entries[0],path:"/other"},...entries.slice(1)]])expect(await verifiedArchiveBytes({list:vi.fn().mockResolvedValue(page(subset,0,null,subset.length))},dir,1)).toBeNull();});
 it("does not list unrelated or unbounded directories",async()=>{const list=vi.fn();expect(await verifiedArchiveBytes({list},"/",1)).toBeNull();expect(await verifiedArchiveBytes({list},dir,500)).toBeNull();expect(list).not.toHaveBeenCalled();});
});
