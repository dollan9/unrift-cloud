"use client";

import { useState } from "react";
import { useToast } from "@/components/ui/Toast";
import type { DesktopDeviceRecord } from "@/lib/workspace/types";

export function DevicesClient({
  initialDesktopDevices,
}: {
  initialDesktopDevices: DesktopDeviceRecord[];
}) {
  const notify = useToast();
  const [devices, setDevices] = useState(initialDesktopDevices);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function revoke(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/workspace/devices/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        notify({ kind: "error", title: "Could not revoke device" });
        return;
      }
      const data = (await res.json()) as { device: DesktopDeviceRecord };
      setDevices((prev) => prev.map((d) => (d.id === id ? data.device : d)));
      notify({ kind: "success", title: "Device revoked", message: "Access token invalidated immediately." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="ws-card" style={{ marginBottom: 16 }}>
      <div className="ws-card-head">
        <h2 className="ws-card-title">UNRIFT Desktop Installations ({devices.length})</h2>
      </div>
      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead>
            <tr>
              <th>Device</th>
              <th>Account / Workspace</th>
              <th>Platform</th>
              <th>Status</th>
              <th>Last sync</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {devices.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>
                  No UNRIFT Desktop installations connected yet. Open UNRIFT Desktop → Settings → UNRIFT Cloud → Connect to UNRIFT Cloud.
                </td>
              </tr>
            ) : (
              devices.map((d) => (
                <tr key={d.id}>
                  <td>
                    <div style={{ fontWeight: 560 }}>{d.name}</div>
                    <div className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)" }}>
                      {d.id} · v{d.appVersion}
                    </div>
                  </td>
                  <td>
                    <div>{d.accountName}</div>
                    <div style={{ fontSize: 11, color: "var(--text-faint)" }}>{d.workspaceName}</div>
                  </td>
                  <td className="mono">{d.platform}</td>
                  <td>
                    <span
                      className={
                        d.status === "online"
                          ? "pill pill-success"
                          : d.status === "revoked"
                            ? "pill pill-danger"
                            : "pill"
                      }
                    >
                      {d.status}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 11 }}>
                    {d.lastSyncAt ? `${d.lastSyncAt.slice(0, 19).replace("T", " ")} (seq ${d.lastSyncSeq})` : "Pending"}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {d.status !== "revoked" ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busyId === d.id}
                        onClick={() => void revoke(d.id)}
                      >
                        {busyId === d.id ? "Revoking…" : "Revoke"}
                      </button>
                    ) : (
                      <span className="hint" style={{ fontSize: 11 }}>Revoked</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
