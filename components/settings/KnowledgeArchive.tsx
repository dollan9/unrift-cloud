"use client";
import {useEffect,useState} from "react";
import {apiGet,apiPost} from "@/lib/client/api";
interface Status{enabled:boolean;caughtUp?:boolean;cursor?:number;cloudHead?:number;baselineVerified?:boolean;verifiedRecords?:number;queued:number;verified:number;withheld?:number;lastError?:string}
export function KnowledgeArchive({connected}:{connected:boolean}){
  const [s,set]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{const c=new AbortController();const refresh=()=>apiGet<Status>("/api/hidrive/knowledge-archive",c.signal).then(set).catch(()=>{});void refresh();const i=setInterval(refresh,30000);return()=>{c.abort();clearInterval(i);};},[connected]);
  async function act(){setBusy(true);setError("");try{set(await apiPost<Status>("/api/hidrive/knowledge-archive",{action:s?.enabled?"disable":"enable"}));}catch(e){setError(e instanceof Error?e.message:"Update failed.");try{set(await apiGet<Status>("/api/hidrive/knowledge-archive"));}catch{}}finally{setBusy(false);}}
  const label=!s?"Status unavailable":!s.enabled?"Off":s.lastError?"Pending retry":!s.baselineVerified?"Preparing the first verified copy":s.caughtUp?"Up to date":"Syncing";
  return <div className="setting-row"><div><div className="setting-label">Shared knowledge archive</div><div className="setting-meta">{error||label}{s?.enabled? ` · ${s.verifiedRecords??0} record changes verified · cursor ${s.cursor??0}/${s.cloudHead??0}`:""}{s?.withheld? ` · ${s.withheld} private or filtered revisions withheld`:""}</div></div><div className="setting-control"><button className="btn btn-ghost btn-sm" disabled={busy||!s||(!connected&&!s.enabled)} onClick={act}>{busy?"Saving…":s?.enabled?"Disable archive":"Enable archive"}</button></div></div>;
}
