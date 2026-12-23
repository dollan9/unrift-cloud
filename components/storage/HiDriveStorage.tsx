"use client";

import {useEffect,useState} from "react";
import Link from "next/link";
import {Icon} from "@/components/ui/Icon";
import {apiGet} from "@/lib/client/api";
import {archiveLabels,formatProviderBytes,type HiDriveStorageSummary} from "@/lib/hidrive/storage-summary";

function useStorageSummary(includeArchiveBytes=false) {
  const [data,setData] = useState<HiDriveStorageSummary|null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<HiDriveStorageSummary>(`/api/hidrive/storage-summary${includeArchiveBytes?"?archiveBytes=1":""}`,controller.signal)
      .then(setData).catch(() => {if(!controller.signal.aborted)setError(true);})
      .finally(() => {if(!controller.signal.aborted)setLoading(false);});
    return () => controller.abort();
  },[includeArchiveBytes]);
  return {data,loading,error};
}

export function HiDriveStorageKpi() {
  const {data,loading} = useStorageSummary();
  return <Link href="/storage" className="ws-kpi" style={{textDecoration:"none"}}>
    <span className="ws-kpi-label">HiDrive storage <Icon name="drive" size={13}/></span>
    <span className="ws-kpi-value">{data?.quota?.usedBytes!=null?formatProviderBytes(data.quota.usedBytes):"—"}</span>
    <span className="ws-kpi-sub">{loading?"Checking capacity…":data?.quota?`of ${formatProviderBytes(data.quota.totalBytes)} · package quota`:data?.archive.status==="up_to_date"?"Archive up to date · quota unavailable":"Quota unavailable"}</span>
  </Link>;
}

export function HiDriveStorageOverview() {
  const {data,loading,error}=useStorageSummary(true);
  const quota=data?.quota;
  const archive=data?.archive;
  const percentage=quota?.usedBytes!=null?Math.min(100,quota.usedBytes/quota.totalBytes*100):0;
  return <section className="ws-card hidrive-storage-card" aria-label="HiDrive storage">
    <div className="ws-card-head">
      <h2 className="ws-card-title"><Icon name="drive" size={18}/> HiDrive storage</h2>
      <Link href="/settings" className="btn btn-secondary btn-sm">Manage storage</Link>
    </div>
    <div className="hidrive-storage-grid">
      <div className="hidrive-storage-quota">
        <p className="metric-label">Package capacity</p>
        <div className="storage-capacity-value">
          <strong className="tabular">{quota?.usedBytes!=null?formatProviderBytes(quota.usedBytes):"—"}</strong>
          {quota?<span>of {formatProviderBytes(quota.totalBytes)}</span>:null}
        </div>
        {quota?<>
          {quota.usedBytes!=null?<div className="meter" role="meter" aria-label="HiDrive package quota used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percentage)}><div className="meter-fill" style={{width:`${percentage}%`}}/></div>:null}
          <p className="meta">{quota.availableBytes!=null?`${formatProviderBytes(quota.availableBytes)} free`:"Usage and free space unavailable"} · Reported by HiDrive for the connected storage package, not just UNRIFT.</p>
          <details className="details"><summary>Exact capacity in bytes</summary><div className="details-body meta">Total: {quota.totalBytes.toLocaleString()} B<br/>Used: {quota.usedBytes!=null?`${quota.usedBytes.toLocaleString()} B`:"Unavailable"}<br/>Free: {quota.availableBytes!=null?`${quota.availableBytes.toLocaleString()} B`:"Unavailable"}</div></details>
        </>:<p className="meta" role="status">{loading?"Checking HiDrive package capacity…":data?.connection==="not_connected"?"Connect HiDrive to check your package quota.":"HiDrive package quota could not be verified. No legacy capacity is substituted."}</p>}
      </div>
      <div className="hidrive-storage-archive">
        <p className="metric-label">Shared knowledge archive</p>
        <span className={`pill ${archive?.status==="up_to_date"?"pill-success":archive?.status==="retry"?"pill-warning":""}`}><Icon name="activity" size={14}/>{loading?"Checking archive…":archiveLabels[archive?.status??"unknown"]}</span>
        {archive?.verifiedBytes!=null?<p className="meta"><strong>{formatProviderBytes(archive.verifiedBytes)}</strong> verified archive storage · {archive.verifiedBytes.toLocaleString()} B</p>:<p className="meta">Verified archive size unavailable.</p>}
        {archive?.verifiedRecords!=null?<p className="meta">{archive.verifiedRecords.toLocaleString()} record changes verified</p>:null}
        <p className="meta">Shared canonical knowledge only. Private records may be excluded by policy.</p>
        {error?<p className="meta">Owner access is required to view HiDrive account details.</p>:null}
      </div>
    </div>
  </section>;
}
