"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { DatabaseRecord, DbPropertyType, DbViewType, StructuredDatabase } from "@/lib/workspace/types";

const VIEW_TYPES: DbViewType[] = ["table", "list", "board", "calendar", "gallery", "timeline"];
const PROP_TYPES: DbPropertyType[] = ["text", "number", "select", "multi_select", "status", "date", "checkbox", "url", "relation", "rollup", "formula"];

export function DatabasesClient({ initialDatabases }: { initialDatabases: StructuredDatabase[] }) {
  const notify = useToast();
  const [dbs, setDbs] = useState(initialDatabases);
  const [activeId, setActiveId] = useState(initialDatabases[0]?.id ?? "");
  const [view, setView] = useState<DbViewType>("table");
  const [newName, setNewName] = useState("");
  const [recTitle, setRecTitle] = useState("");
  const [recStatus, setRecStatus] = useState("Planned");
  const [recDue, setRecDue] = useState("");
  const [filterText, setFilterText] = useState("");
  const [sortBy, setSortBy] = useState("title");
  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [addingProp, setAddingProp] = useState(false);
  const [propName, setPropName] = useState("");
  const [propType, setPropType] = useState<DbPropertyType>("text");
  const [propFormula, setPropFormula] = useState("");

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

  async function addProperty(e: React.FormEvent) {
    e.preventDefault();
    if (!active || !propName.trim()) return;
    const res = await fetch("/api/workspace/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_property",
        dbId: active.id,
        name: propName.trim(),
        type: propType,
        formulaExpression: propType === "formula" ? propFormula.trim() : undefined,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { database?: StructuredDatabase; error?: string };
    if (!res.ok || !data.database) {
      notify({ kind: "error", title: "Property failed", message: data.error });
      return;
    }
    setDbs((prev) => prev.map((d) => (d.id === data.database!.id ? data.database! : d)));
    setPropName("");
    setPropFormula("");
    setAddingProp(false);
    notify({ kind: "success", title: `Added ${propType} property` });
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
        values: { title: recTitle.trim(), status: recStatus, owner: "Owner", due: recDue || "" },
      }),
    });
    if (res.ok) {
      const { record } = (await res.json()) as { record: DatabaseRecord };
      setDbs((prev) => prev.map((d) => (d.id === active.id ? { ...d, records: [...d.records, record] } : d)));
      setRecTitle("");
      setRecDue("");
    }
  }

  function startEditRecord(rec: DatabaseRecord) {
    if (!active) return;
    const draft: Record<string, string> = {};
    for (const p of active.properties) {
      const v = rec.values[p.id];
      draft[p.id] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
    }
    setEditingRecId(rec.id);
    setEditDraft(draft);
  }

  async function saveRecordEdit(rec: DatabaseRecord) {
    if (!active) return;
    const values: DatabaseRecord["values"] = {};
    for (const p of active.properties) {
      if (p.type === "formula" || p.type === "rollup") continue;
      const raw = editDraft[p.id] ?? "";
      if (p.type === "number") values[p.id] = raw ? Number(raw) : null;
      else if (p.type === "checkbox") values[p.id] = raw === "true" || raw === "1";
      else if (p.type === "multi_select") values[p.id] = raw.split(",").map((s) => s.trim()).filter(Boolean);
      else values[p.id] = raw;
    }
    const res = await fetch("/api/workspace/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_record", dbId: active.id, recordId: rec.id, values }),
    });
    if (res.ok) {
      const { record } = (await res.json()) as { record: DatabaseRecord };
      setDbs((prev) =>
        prev.map((d) =>
          d.id === active.id ? { ...d, records: d.records.map((r) => (r.id === record.id ? record : r)) } : d,
        ),
      );
      setEditingRecId(null);
      notify({ kind: "success", title: "Record updated" });
    }
  }

  async function quickStatus(rec: DatabaseRecord, nextStatus: string) {
    if (!active) return;
    const res = await fetch("/api/workspace/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_record", dbId: active.id, recordId: rec.id, values: { status: nextStatus } }),
    });
    if (res.ok) {
      const { record } = (await res.json()) as { record: DatabaseRecord };
      setDbs((prev) =>
        prev.map((d) =>
          d.id === active.id ? { ...d, records: d.records.map((r) => (r.id === record.id ? record : r)) } : d,
        ),
      );
    }
  }

  async function deleteRecord(recordId: string) {
    if (!active) return;
    const res = await fetch("/api/workspace/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_record", dbId: active.id, recordId }),
    });
    if (res.ok) {
      setDbs((prev) =>
        prev.map((d) => (d.id === active.id ? { ...d, records: d.records.filter((r) => r.id !== recordId) } : d)),
      );
      notify({ kind: "success", title: "Record deleted" });
    }
  }

  const visibleRecords = active
    ? active.records
        .filter((r) => !filterText.trim() || JSON.stringify(r.values).toLowerCase().includes(filterText.toLowerCase()))
        .slice()
        .sort((a, b) => String(a.values[sortBy] ?? "").localeCompare(String(b.values[sortBy] ?? "")))
    : [];

  const statusOptions = active?.properties.find((p) => p.id === "status")?.options ?? ["Planned", "Active", "Review", "Done"];

  return (
    <div>
      <div className="ws-toolbar">
        <form onSubmit={createDb} style={{ display: "flex", gap: 6 }}>
          <input className="input" placeholder="New database name…" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Create</button>
        </form>
        {active ? (
          <div className="ws-tabs" style={{ marginLeft: "auto" }}>
            {VIEW_TYPES.map((v) => (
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
          <p>Create a typed database and switch freely between Table, List, Board, Calendar, Gallery, and Timeline over one record set.</p>
        </div>
      ) : (
        <div>
          <div className="ws-toolbar" style={{ flexWrap: "wrap" }}>
            <select className="input" value={activeId} onChange={(e) => setActiveId(e.target.value)}>
              {dbs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.records.length})</option>)}
            </select>
            <input className="input" placeholder="Filter records…" value={filterText} onChange={(e) => setFilterText(e.target.value)} style={{ width: 160 }} />
            <select className="input" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              {active.properties.map((p) => <option key={p.id} value={p.id}>Sort: {p.name}</option>)}
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddingProp((v) => !v)}>+ Property</button>
            <form onSubmit={addRecord} style={{ display: "flex", gap: 6, flex: 1, minWidth: 260 }}>
              <input className="input" placeholder="Add record title…" value={recTitle} onChange={(e) => setRecTitle(e.target.value)} style={{ flex: 1 }} />
              <select className="input" value={recStatus} onChange={(e) => setRecStatus(e.target.value)}>
                {statusOptions.map((o) => <option key={o}>{o}</option>)}
              </select>
              <input type="date" className="input" value={recDue} onChange={(e) => setRecDue(e.target.value)} style={{ width: 135 }} />
              <button type="submit" className="btn btn-primary btn-sm">Add</button>
            </form>
          </div>

          {addingProp ? (
            <form onSubmit={addProperty} className="ws-card" style={{ marginBottom: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input className="input" placeholder="Property name (e.g. Score, Tags)" value={propName} onChange={(e) => setPropName(e.target.value)} required />
              <select className="input" value={propType} onChange={(e) => setPropType(e.target.value as DbPropertyType)}>
                {PROP_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              {propType === "formula" ? (
                <input className="input mono" placeholder="e.g. sum(a, b) or concat(title, ' - ', status)" value={propFormula} onChange={(e) => setPropFormula(e.target.value)} style={{ minWidth: 240 }} />
              ) : null}
              <button type="submit" className="btn btn-primary btn-sm">Save property</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddingProp(false)}>Cancel</button>
            </form>
          ) : null}

          {view === "table" ? (
            <div className="ws-table-wrap">
              <table className="ws-table">
                <thead>
                  <tr>
                    {active.properties.map((p) => (
                      <th key={p.id}>{p.name} <span style={{ fontSize: 10, color: "var(--text-faint)" }}>({p.type})</span></th>
                    ))}
                    <th style={{ width: 120 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRecords.length === 0 ? (
                    <tr><td colSpan={active.properties.length + 1} style={{ textAlign: "center", padding: 24, color: "var(--text-faint)" }}>No records match.</td></tr>
                  ) : (
                    visibleRecords.map((r) => (
                      <tr key={r.id}>
                        {active.properties.map((p) => (
                          <td key={p.id}>
                            {editingRecId === r.id && p.type !== "formula" && p.type !== "rollup" ? (
                              <input
                                className="input"
                                style={{ height: 26, fontSize: 12 }}
                                value={editDraft[p.id] ?? ""}
                                onChange={(e) => setEditDraft((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              />
                            ) : (
                              String(Array.isArray(r.values[p.id]) ? (r.values[p.id] as string[]).join(", ") : (r.values[p.id] ?? "—"))
                            )}
                          </td>
                        ))}
                        <td>
                          {editingRecId === r.id ? (
                            <div style={{ display: "flex", gap: 4 }}>
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveRecordEdit(r)}>Save</button>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingRecId(null)}>×</button>
                            </div>
                          ) : (
                            <div style={{ display: "flex", gap: 4 }}>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEditRecord(r)}>Edit</button>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deleteRecord(r.id)}>Del</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : null}

          {view === "list" ? (
            <div className="ws-card">
              {visibleRecords.length === 0 ? (
                <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No records match.</p>
              ) : (
                visibleRecords.map((r) => (
                  <div key={r.id} className="health-row" style={{ gap: 10 }}>
                    <strong style={{ flex: 1 }}>{String(r.values.title ?? "Untitled")}</strong>
                    <span className="pill">{String(r.values.status ?? "—")}</span>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{String(r.values.due || "No date")}</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deleteRecord(r.id)}>Delete</button>
                  </div>
                ))
              )}
            </div>
          ) : null}

          {view === "board" ? (
            <div className="ws-kanban">
              {statusOptions.map((status) => {
                const colRecs = visibleRecords.filter((r) => String(r.values.status ?? "Planned") === status);
                return (
                  <div key={status} className="ws-kanban-col">
                    <div className="ws-kanban-col-head"><span>{status}</span><span className="mono">{colRecs.length}</span></div>
                    {colRecs.map((r) => (
                      <div key={r.id} className="ws-issue-card">
                        <strong>{String(r.values.title ?? "Untitled")}</strong>
                        <div style={{ display: "flex", gap: 4, marginTop: 6, flexWrap: "wrap" }}>
                          {statusOptions.filter((s) => s !== status).map((next) => (
                            <button key={next} type="button" className="btn btn-secondary btn-sm" style={{ fontSize: 10, padding: "2px 6px" }} onClick={() => void quickStatus(r, next)}>→ {next}</button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          ) : null}

          {view === "calendar" ? (
            <div className="ws-card">
              <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Scheduled records</h3>
              {visibleRecords.filter((r) => Boolean(r.values.due)).length === 0 ? (
                <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>Assign a due date to records to plot them on the calendar.</p>
              ) : (
                visibleRecords
                  .filter((r) => Boolean(r.values.due))
                  .sort((a, b) => String(a.values.due).localeCompare(String(b.values.due)))
                  .map((r) => (
                    <div key={r.id} className="health-row">
                      <span className="mono" style={{ minWidth: 96 }}>{String(r.values.due)}</span>
                      <span style={{ flex: 1, fontWeight: 500 }}>{String(r.values.title ?? "Untitled")}</span>
                      <span className="pill">{String(r.values.status ?? "—")}</span>
                    </div>
                  ))
              )}
            </div>
          ) : null}

          {view === "gallery" ? (
            <div className="ws-grid-3">
              {visibleRecords.map((r) => (
                <div key={r.id} className="ws-card">
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>{String(r.values.title ?? "Untitled")}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span className="pill">{String(r.values.status ?? "—")}</span>
                    {r.values.due ? <span className="mono pill">{String(r.values.due)}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {view === "timeline" ? (
            <div className="ws-card">
              <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Timeline progression</h3>
              {visibleRecords.length === 0 ? (
                <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No records to plot.</p>
              ) : (
                visibleRecords.map((r) => {
                  const st = String(r.values.status ?? "Planned");
                  const pct = st === "Done" ? 100 : st === "Review" ? 75 : st === "Active" ? 45 : 15;
                  return (
                    <div key={r.id} style={{ marginBottom: 10 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 4 }}>
                        <span>{String(r.values.title ?? "Untitled")}</span>
                        <span className="mono" style={{ color: "var(--text-faint)" }}>{String(r.values.due || "Unscheduled")} · {st}</span>
                      </div>
                      <div style={{ height: 7, background: "var(--bg-subtle)", borderRadius: 4, overflow: "hidden", border: "1px solid var(--border)" }}>
                        <div style={{ width: `${pct}%`, height: "100%", background: pct === 100 ? "var(--success)" : "var(--accent)" }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
