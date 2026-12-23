import {HIDRIVE_API_BASE_URL} from "./config";
import type {StoredHiDriveTokens} from "./token-store";
import type {HiDriveStorageSummary} from "./storage-summary";

/** GET /zone's root zone represents the purchased HiDrive package, not the archive folder. */
export function parseRootQuota(value:unknown,now=Date.now()):HiDriveStorageSummary["quota"] {
  if(!Array.isArray(value))return null;
  const roots=value.filter(row=>row && typeof row==="object" && row.name==="root");
  if(roots.length!==1)return null;
  const row=roots[0];
  const valid=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
  if(!valid(row.quota)||row.quota===0||!valid(row.used)||!valid(row.available))return null;
  return {totalBytes:row.quota,usedBytes:row.used,availableBytes:row.available,scope:"package",source:"root_zone",checkedAt:new Date(now).toISOString()};
}

/** Do not refresh or persist a grant here. The archive engine owns refresh and its lease. */
export async function readRootQuota(grant:StoredHiDriveTokens,fetchImpl:typeof fetch=fetch,now=Date.now()) {
  if(!grant.accessToken||grant.accessTokenExpiresAt<=now+10_000)return null;
  try {
    const response=await fetchImpl(`${HIDRIVE_API_BASE_URL}/zone`,{
      headers:{Authorization:`Bearer ${grant.accessToken}`,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(6000),
    });
    if(!response.ok)return null;
    const value=await response.json();
    const root=parseRootQuota(value,now);
    if(root)return root;
    if(!Array.isArray(value)||value.some(row=>row?.name==="root"))return null;
    const fallback=await fetchImpl(`${HIDRIVE_API_BASE_URL}/features?fields=quota`,{
      headers:{Authorization:`Bearer ${grant.accessToken}`,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(6000),
    });
    if(!fallback.ok)return null;
    const features=await fallback.json();
    if(typeof features?.quota!=="number"||!Number.isSafeInteger(features.quota)||features.quota<=0)return null;
    return {totalBytes:features.quota,usedBytes:null,availableBytes:null,scope:"package" as const,source:"tariff_features" as const,checkedAt:new Date(now).toISOString()};
  }catch{return null;}
}
