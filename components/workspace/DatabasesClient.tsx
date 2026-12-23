"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { DatabaseRecord, DbViewType, StructuredDatabase } from "@/lib/workspace/types";

export function DatabasesClient({ initialDatabases }: { initialDatabases: StructuredDatabase[] }) {
  const notify = useToast();
  const [dbs, setDbs] = useState(initialDatabases);
  const [activeId, setActiveId] = useState(initialDatabases[0]?.id ?? "");
  const [view, setView] = useState<DbViewType>("table");
  const [newName, setNewName] = useState("");
  const [recTitle, setRecTitle] = useState("");
  const [recStatus, setRecStatus] = useState("Planned");

  const active = dbs.find((d) => d.id === activeId) ?? null;

  async function createDb(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await fetch("/api/workspace/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName.trim() }),
    });
    if (res.ok) {
      const { database } = (await res.json()) as { database: StructuredDatabase };
      setDbs((prev) => [...prev, database]);
      setActiveId(database.id);
      setNewName("");
      notify({ kind: "success", title: "Database created" });
    }
  }

  async function addRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!active || !recTitle.trim()) return;
    const res = await fetch("/api/workspace/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_record",
        dbId: active.id,
        values: { title: recTitle.trim(), status: recStatus, owner: "Owner", due: "" },
      }),
    });
    if (res.ok) {
      const { record } = (await res.json()) as { record: DatabaseRecord };
      setDbs((prev) => prev.map((d) => (d.id === active.id ? { ...d, records: [...d.records, record] } : d)));
      setRecTitle("");
    }
  }

  return (
    <div>
      <div className="ws-toolbar">
        <form onSubmit={createDb} style={{ display: "flex", gap: 6 }}>
          <input className="input" placeholder="New database name…" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Create</button>
        </form>
        {active ? (
          <div className="ws-tabs" style={{ marginLeft: "auto" }}>
            {(["table", "list", "board", "calendar", "gallery"] as DbViewType[]).map((v) => (
              <button key={v} type="button" className="ws-tab" data-active={view === v} onClick={() => setView(v)}>
                {v[0]!.toUpperCase() + v.slice(1)}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {!active ? (
        <div className="ws-empty">
          <Icon name="table" size={24} />
          <h3>No structured databases yet</h3>
          <p>Create a typed database and switch freely between Table, List, Board, Calendar, and Gallery over the same records.</p>
        </div>
      ) : (
        <div>
          <div className="ws-toolbar">
            <select className="input" value={activeId} onChange={(e) => setActiveId(e.target.value)}>
              {dbs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.records.length})</option>)}
            </select>
            <form onSubmit={addRecord} style={{ display: "flex", gap: 6, flex: 1 }}>
              <input className="input" placeholder="Add record title…" value={recTitle} onChange={(e) => setRecTitle(e.target.value)} style={{ flex: 1, maxWidth: 300 }} />
              <select className="input" value={recStatus} onChange={(e) => setRecStatus(e.target.value)}>
                <option>Planned</option><option>Active</option><option>Review</option><option>Done</option>
              </select>
              <button type="submit" className="btn btn-secondary btn-sm">Add record</button>
            </form>
          </div>

          {view === "table" || view === "list" || view === "calendar" ? (
            <div className="ws-table-wrap">
              <table className="ws-table">
                <thead>
                  <tr>{active.properties.map((p) => <th key={p.id}>{p.name}</th>)}</tr>
                </thead>
                <tbody>
                  {active.records.length === 0 ? (
                    <tr><td colSpan={active.properties.length} style={{ textAlign: "center", padding: 24, color: "var(--text-faint)" }}>No records yet.</td></tr>
                  ) : (
                    active.records.map((r) => (
                      <tr key={r.id}>
                        {active.properties.map((p) => <td key={p.id}>{String(r.values[p.id] ?? "—")}</td>)}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : null}

          {view === "board" ? (
            <div className="ws-kanban">
              {["Planned", "Active", "Review", "Done"].map((status) => (
                <div key={status} className="ws-kanban-col">
                  <div className="ws-kanban-col-head"><span>{status}</span></div>
                  {active.records.filter((r) => r.values.status === status).map((r) => (
                    <div key={r.id} className="ws-issue-card"><strong>{String(r.values.title ?? "Untitled")}</strong></div>
                  ))}
                </div>
              ))}
            </div>
          ) : null}

          {view === "gallery" ? (
            <div className="ws-grid-3">
              {active.records.map((r) => (
                <div key={r.id} className="ws-card">
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{String(r.values.title ?? "Untitled")}</div>
                  <span className="pill">{String(r.values.status ?? "—")}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
