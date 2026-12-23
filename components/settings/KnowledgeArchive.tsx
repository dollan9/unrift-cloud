"use client";
import {useEffect,useState} from "react";
import {apiGet,apiPost} from "@/lib/client/api";
interface Status{enabled:boolean;recoveryVersion?:number;recoveryBackfillVerified?:boolean;caughtUp?:boolean;cursor?:number;cloudHead?:number;baselineVerified?:boolean;verifiedRecords?:number;queued:number;verified:number;withheld?:number;lastError?:string}
export function KnowledgeArchive({connected}:{connected:boolean}){
  const [s,set]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{const c=new AbortController();const refresh=()=>apiGet<Status>("/api/hidrive/knowledge-archive",c.signal).then(set).catch(()=>{});void refresh();const i=setInterval(refresh,30000);return()=>{c.abort();clearInterval(i);};},[connected]);
  async function act(action:"enable_recovery"|"enable"|"disable"){
    setBusy(true);setError("");try{set(await apiPost<Status>("/api/hidrive/knowledge-archive",{action}));}catch(e){setError(e instanceof Error?e.message:"Update failed.");try{set(await apiGet<Status>("/api/hidrive/knowledge-archive"));}catch{}}finally{setBusy(false);}
  }
  const full=s?.recoveryVersion===2;
  const label=!s?"Status unavailable":!s.enabled?"Off":s.lastError?"Pending retry":!s.baselineVerified?"Preparing the first verified copy":full&&!s.recoveryBackfillVerified?"Backfilling workspace records":s.caughtUp?"Up to date":"Syncing";
  return <div className="setting-row"><div><div className="setting-label">{full?"Workspace recovery":"HiDrive recovery"}</div><div className="setting-meta">{error||label}{s?.enabled? ` · ${s.verifiedRecords??0} changes verified · cursor ${s.cursor??0}/${s.cloudHead??0}`:""}</div>{!full&&<div className="setting-meta">Workspace recovery includes eligible projects, notes, tasks, knowledge, and relationships. Private records, sign-in details, and unrelated files stay out.</div>}</div><div className="setting-control">
  {(!full||!s?.enabled)&&<button className="btn btn-ghost btn-sm" disabled={busy||!s||(!connected&&!s.enabled)} onClick={()=>act("enable_recovery")}>{busy?"Saving…":"Enable workspace recovery"}</button>}
  {!s?.enabled&&!full&&<button className="btn btn-ghost btn-sm" disabled={busy||!s||!connected} onClick={()=>act("enable")}>Shared knowledge only</button>}
  {s?.enabled&&<button className="btn btn-ghost btn-sm" disabled={busy} onClick={()=>act("disable")}>Disable</button>}
  </div></div>;
}
