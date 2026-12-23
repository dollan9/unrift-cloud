"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { KnowledgeDoc, Project } from "@/lib/workspace/types";

export function KnowledgeClient({
  initialDocs,
  projects,
  openCreateInitially = false,
}: {
  initialDocs: KnowledgeDoc[];
  projects: Project[];
  openCreateInitially?: boolean;
}) {
  const notify = useToast();
  const [docs, setDocs] = useState(initialDocs);
  const [selected, setSelected] = useState<KnowledgeDoc | null>(initialDocs[0] ?? null);
  const [creating, setCreating] = useState(openCreateInitially);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [projectId, setProjectId] = useState("");
  const [search, setSearch] = useState("");

  async function saveDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const res = await fetch("/api/workspace/knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity: "doc",
        title: title.trim(),
        content,
        projectId: projectId || null,
        scope: projectId ? "project" : "global",
      }),
    });
    if (res.ok) {
      const { doc } = (await res.json()) as { doc: KnowledgeDoc };
      setDocs((prev) => [doc, ...prev]);
      setSelected(doc);
      setTitle("");
      setContent("");
      setCreating(false);
      notify({ kind: "success", title: "Document saved" });
    }
  }

  async function verifyDoc(doc: KnowledgeDoc) {
    const res = await fetch("/api/workspace/knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entity: "doc", id: doc.id, verification: "verified" }),
    });
    if (res.ok) {
      const { doc: updated } = (await res.json()) as { doc: KnowledgeDoc };
      setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setSelected(updated);
      notify({ kind: "success", title: "Document marked verified" });
    }
  }

  const filtered = docs.filter((d) => `${d.title} ${d.content}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="ws-split">
      <aside className="ws-split-side">
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <input className="input" placeholder="Search docs…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ height: 30, fontSize: 12, flex: 1 }} />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)} aria-label="New document">
            <Icon name="plus" size={13} />
          </button>
        </div>
        {filtered.length === 0 ? (
          <p style={{ fontSize: 12, color: "var(--text-faint)", padding: 8 }}>No documents yet.</p>
        ) : (
          filtered.map((d) => (
            <button
              key={d.id}
              type="button"
              className="cmd-item"
              data-active={!creating && selected?.id === d.id}
              onClick={() => { setCreating(false); setSelected(d); }}
            >
              <Icon name="file-text" size={13} />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.title}</span>
              <span className="mono" style={{ fontSize: 10, color: "var(--text-faint)" }}>v{d.currentVersion}</span>
            </button>
          ))
        )}
      </aside>
      <div className="ws-split-main">
        {creating ? (
          <form onSubmit={saveDoc} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h3 className="ws-card-title">New knowledge document</h3>
            <input className="input" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Global permanent knowledge</option>
              {projects.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
            </select>
            <textarea className="input mono" rows={12} placeholder="Write Markdown documentation, specs, or verified notes…" value={content} onChange={(e) => setContent(e.target.value)} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm">Save document</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
        ) : selected ? (
          <div>
            <div className="ws-card-head">
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>{selected.title}</h2>
                <div style={{ fontSize: 11.5, color: "var(--text-faint)", marginTop: 4 }}>
                  {selected.scope} · v{selected.currentVersion} · {selected.verification} · source: {selected.source}
                </div>
              </div>
              {selected.verification !== "verified" ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void verifyDoc(selected)}>Mark verified</button>
              ) : (
                <span className="pill pill-success">verified</span>
              )}
            </div>
            <pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 12.5, lineHeight: 1.6, background: "var(--bg-subtle)", padding: 14, borderRadius: "var(--radius-md)", border: "1px solid var(--border)" }}>
              {selected.content}
            </pre>
            <div style={{ marginTop: 14 }}>
              <h4 style={{ fontSize: 12, margin: "0 0 6px" }}>Version History ({selected.versions.length})</h4>
              {selected.versions.map((v) => (
                <div key={v.version} className="health-row">
                  <span>v{v.version} · {v.summary}</span>
                  <span className="mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>{v.checksum.slice(0, 12)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="ws-empty" style={{ margin: "auto" }}>
            <Icon name="knowledge" size={24} />
            <h3>No knowledge document selected</h3>
            <p>Create versioned Markdown specs, architecture notes, and verified permanent knowledge.</p>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>New document</button>
          </div>
        )}
      </div>
    </div>
  );
}
