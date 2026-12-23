import {describe,it,expect,vi} from "vitest";
import {parseRootQuota,readRootQuota} from "@/lib/hidrive/quota";
import {formatProviderBytes} from "@/lib/hidrive/storage-summary";
const root={name:"root",quota:1099511627776,used:1646070972,available:1097865556804};
const token={accessToken:"fixture-only",refreshToken:"fixture-refresh",accessTokenExpiresAt:100000,scope:"admin,rw",tokenType:"Bearer",accountId:null,alias:null,updatedAt:0};
describe("HiDrive package quota",()=>{
  it("uses only the exact root zone and reports provider free space",()=>{
    const q=parseRootQuota([{name:"users",quota:5,used:2,available:3},root],0);
    expect(q).toEqual({totalBytes:root.quota,usedBytes:root.used,availableBytes:root.available,scope:"package",source:"root_zone",checkedAt:new Date(0).toISOString()});
    expect(formatProviderBytes(q!.totalBytes)).toBe("1 TiB");
  });
  it("rejects malformed, ambiguous or incomplete root zones",()=>{
    for(const input of [null,{},[],[{...root,name:"ROOT"}],[root,root],[{...root,quota:0}],[{...root,used:-1}],[{...root,available:"3"}],[{...root,available:undefined}],[{...root,used:NaN}]])expect(parseRootQuota(input)).toBeNull();
  });
  it("makes only a read-only request and never returns credentials",async()=>{
    const fetchImpl=vi.fn(async()=>new Response(JSON.stringify([root]),{status:200}));
    const output=await readRootQuota(token,fetchImpl as typeof fetch,0);
    expect(fetchImpl).toHaveBeenCalledWith("https://api.hidrive.strato.com/2.1/zone",expect.objectContaining({cache:"no-store",redirect:"error",headers:{Authorization:"Bearer fixture-only",Accept:"application/json"}}));
    expect(JSON.stringify(output)).not.toContain("fixture");
  });
  it("uses tariff capacity only if root zone is absent",async()=>{
    const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify([{name:"users",quota:20}]))).mockResolvedValueOnce(new Response(JSON.stringify({quota:root.quota})));
    expect(await readRootQuota(token,fetchImpl,0)).toEqual({totalBytes:root.quota,usedBytes:null,availableBytes:null,scope:"package",source:"tariff_features",checkedAt:new Date(0).toISOString()});
  });
  it("does not refresh expired tokens or fabricate fallback quota",async()=>{
    const fetchImpl=vi.fn(async()=>new Response(null,{status:401}));
    expect(await readRootQuota(token,fetchImpl as typeof fetch,100000)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await readRootQuota(token,fetchImpl as typeof fetch,0)).toBeNull();
  });
});
