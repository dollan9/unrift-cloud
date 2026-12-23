"use client";

import { useState } from "react";
import { useToast } from "@/components/ui/Toast";
import type { SyncChange, SyncConflict } from "@/lib/workspace/types";

export function SyncClient({
  currentSeq,
  changes,
  initialConflicts,
  updatedAt,
}: {
  currentSeq: number;
  changes: SyncChange[];
  initialConflicts: SyncConflict[];
  updatedAt: string;
}) {
  const notify = useToast();
  const [conflicts, setConflicts] = useState(initialConflicts);

  async function resolve(id: string, resolution: "keep_server" | "accept_client") {
    const res = await fetch("/api/workspace/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve_conflict", id, resolution }),
    });
    if (res.ok) {
      const { conflict } = (await res.json()) as { conflict: SyncConflict };
      setConflicts((prev) => prev.map((c) => (c.id === id ? conflict : c)));
      notify({ kind: "success", title: "Conflict resolved" });
    }
  }

  async function exportSnapshot() {
    const res = await fetch("/api/workspace/sync?view=snapshot");
    if (!res.ok) return;
    const { snapshot } = await res.json();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `unrift-workspace-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify({ kind: "success", title: "SHA-256 verified snapshot downloaded" });
  }

  return (
    <div className="ws-grid">
      <div className="ws-grid-3">
        <div className="ws-kpi"><span className="ws-kpi-label">Sync cursor seq</span><span className="ws-kpi-value">{currentSeq}</span></div>
        <div className="ws-kpi"><span className="ws-kpi-label">Open conflicts</span><span className="ws-kpi-value">{conflicts.filter((c) => !c.resolved).length}</span></div>
        <div className="ws-kpi"><span className="ws-kpi-label">Last update</span><span className="mono" style={{ fontSize: 12 }}>{updatedAt}</span></div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void exportSnapshot()}>
          Export SHA-256 Snapshot
        </button>
      </div>

      <section className="ws-card">
        <h3 className="ws-card-title" style={{ marginBottom: 8 }}>Conflicts ({conflicts.length})</h3>
        {conflicts.length === 0 ? (
          <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No synchronization conflicts.</p>
        ) : (
          conflicts.map((c) => (
            <div key={c.id} className="health-row">
              <div>
                <strong>{c.entityType}:{c.entityId}</strong>
                <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{c.reason}</div>
              </div>
              {c.resolved ? (
                <span className="pill pill-success">{c.resolution}</span>
              ) : (
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void resolve(c.id, "keep_server")}>Keep server</button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void resolve(c.id, "accept_client")}>Accept client</button>
                </div>
              )}
            </div>
          ))
        )}
      </section>

      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead><tr><th>Seq</th><th>Entity</th><th>Op</th><th>Version</th><th>Device</th><th>At</th></tr></thead>
          <tbody>
            {changes.length === 0 ? (
              <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--text-faint)" }}>No changes logged yet.</td></tr>
            ) : (
              changes.slice(-40).reverse().map((c) => (
                <tr key={c.seq}>
                  <td className="mono">{c.seq}</td>
                  <td className="mono">{c.entityType}:{c.entityId}</td>
                  <td><span className="pill">{c.op}</span></td>
                  <td className="mono">v{c.version}</td>
                  <td>{c.deviceId}</td>
                  <td className="mono" style={{ fontSize: 11 }}>{c.at}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
