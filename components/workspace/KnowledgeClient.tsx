"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { KnowledgeDoc, Project } from "@/lib/workspace/types";

function extractHeadings(md: string): string[] {
  return md
    .split("\n")
    .map((line) => line.match(/^#{1,3}\s+(.+?)\s*#*$/)?.[1]?.trim() ?? "")
    .filter(Boolean);
}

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
  const [editing, setEditing] = useState(false);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [projectId, setProjectId] = useState("");
  const [parentId, setParentId] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [search, setSearch] = useState("");

  function startEdit(doc: KnowledgeDoc) {
    setTitle(doc.title);
    setContent(doc.content);
    setParentId(doc.parentId ?? "");
    setEditSummary("");
    setCreating(false);
    setEditing(true);
  }

  function startCreate() {
    setTitle("");
    setContent("");
    setProjectId("");
    setParentId("");
    setEditing(false);
    setCreating(true);
  }

  async function saveNewDoc(e: React.FormEvent) {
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
        parentId: parentId || null,
        scope: projectId ? "project" : "global",
      }),
    });
    if (res.ok) {
      const { doc } = (await res.json()) as { doc: KnowledgeDoc };
      setDocs((prev) => [doc, ...prev]);
      setSelected(doc);
      setCreating(false);
      notify({ kind: "success", title: "Document saved" });
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify({ kind: "error", title: "Save failed", message: err.error });
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !title.trim()) return;
    const res = await fetch("/api/workspace/knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity: "doc",
        id: selected.id,
        title: title.trim(),
        content,
        parentId: parentId || null,
        summary: editSummary.trim() || undefined,
        expectedVersion: selected.currentVersion,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { doc?: KnowledgeDoc; error?: string };
    if (!res.ok || !data.doc) {
      notify({ kind: "error", title: "Update failed", message: data.error });
      return;
    }
    setDocs((prev) => prev.map((d) => (d.id === data.doc!.id ? data.doc! : d)));
    setSelected(data.doc);
    setEditing(false);
    notify({ kind: "success", title: `Saved revision v${data.doc.currentVersion}` });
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

  async function deleteDoc(doc: KnowledgeDoc) {
    const res = await fetch("/api/workspace/knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_doc", id: doc.id }),
    });
    if (res.ok) {
      const remaining = docs.filter((d) => d.id !== doc.id);
      setDocs(remaining);
      setSelected(remaining[0] ?? null);
      setEditing(false);
      notify({ kind: "success", title: "Document deleted" });
    }
  }

  const filtered = docs.filter((d) => `${d.title} ${d.content} ${d.tags.join(" ")}`.toLowerCase().includes(search.toLowerCase()));
  const incomingBacklinks = selected
    ? docs.filter(
        (other) =>
          other.id !== selected.id &&
          other.backlinks.some(
            (b) => b.toLowerCase() === selected.title.toLowerCase() || b === selected.id || b.toLowerCase() === selected.slug,
          ),
      )
    : [];
  const childDocs = selected ? docs.filter((d) => d.parentId === selected.id) : [];
  const headings = selected ? extractHeadings(selected.content) : [];

  return (
    <div className="ws-split">
      <aside className="ws-split-side">
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <input className="input" placeholder="Search docs…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ height: 30, fontSize: 12, flex: 1 }} />
          <button type="button" className="btn btn-primary btn-sm" onClick={startCreate} aria-label="New document">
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
              style={{ paddingLeft: d.parentId ? 20 : undefined }}
              onClick={() => {
                setCreating(false);
                setEditing(false);
                setSelected(d);
              }}
            >
              <Icon name="file-text" size={13} />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {d.parentId ? "↳ " : ""}
                {d.title}
              </span>
              <span className="mono" style={{ fontSize: 10, color: "var(--text-faint)" }}>v{d.currentVersion}</span>
            </button>
          ))
        )}
      </aside>
      <div className="ws-split-main">
        {creating ? (
          <form onSubmit={saveNewDoc} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h3 className="ws-card-title">New knowledge document</h3>
            <input className="input" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            <div className="ws-grid-2">
              <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Global permanent knowledge</option>
                {projects.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
              </select>
              <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">Top-level document</option>
                {docs.map((d) => <option key={d.id} value={d.id}>Sub-page of: {d.title}</option>)}
              </select>
            </div>
            <textarea className="input mono" rows={12} placeholder="Write Markdown documentation, specs, or [[Linked Doc]] references…" value={content} onChange={(e) => setContent(e.target.value)} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm">Save document</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
        ) : editing && selected ? (
          <form onSubmit={saveEdit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="ws-card-head">
              <h3 className="ws-card-title">Edit document · v{selected.currentVersion}</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)}>Cancel</button>
            </div>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
            <div className="ws-grid-2">
              <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">Top-level document</option>
                {docs.filter((d) => d.id !== selected.id).map((d) => (
                  <option key={d.id} value={d.id}>Sub-page of: {d.title}</option>
                ))}
              </select>
              <input className="input" placeholder="Revision summary (optional)" value={editSummary} onChange={(e) => setEditSummary(e.target.value)} />
            </div>
            <textarea className="input mono" rows={14} value={content} onChange={(e) => setContent(e.target.value)} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm">Save new version</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)}>Discard</button>
            </div>
          </form>
        ) : selected ? (
          <div>
            <div className="ws-card-head">
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>{selected.title}</h2>
                <div style={{ fontSize: 11.5, color: "var(--text-faint)", marginTop: 4 }}>
                  {selected.scope} · v{selected.currentVersion} · {selected.verification} · source: {selected.source}
                  {selected.parentId ? ` · parent: ${docs.find((d) => d.id === selected.parentId)?.title ?? selected.parentId}` : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEdit(selected)}>Edit</button>
                {selected.verification !== "verified" ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void verifyDoc(selected)}>Verify</button>
                ) : (
                  <span className="pill pill-success">verified</span>
                )}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deleteDoc(selected)}>Delete</button>
              </div>
            </div>

            {headings.length > 0 ? (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                {headings.map((h) => (
                  <span key={h} className="pill" style={{ fontSize: 11 }}>§ {h}</span>
                ))}
              </div>
            ) : null}

            <pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 12.5, lineHeight: 1.6, background: "var(--bg-subtle)", padding: 14, borderRadius: "var(--radius-md)", border: "1px solid var(--border)" }}>
              {selected.content}
            </pre>

            {(selected.backlinks.length > 0 || incomingBacklinks.length > 0 || childDocs.length > 0) ? (
              <div className="ws-grid-2" style={{ marginTop: 12 }}>
                <div>
                  <h4 style={{ fontSize: 12, margin: "0 0 6px" }}>Links & Backlinks</h4>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {selected.backlinks.map((target) => {
                      const match = docs.find((d) => d.title.toLowerCase() === target.toLowerCase() || d.id === target || d.slug === target.toLowerCase());
                      return (
                        <button
                          key={target}
                          type="button"
                          className="pill pill-accent"
                          style={{ cursor: match ? "pointer" : "default" }}
                          onClick={() => { if (match) setSelected(match); }}
                        >
                          → [[{target}]]
                        </button>
                      );
                    })}
                    {incomingBacklinks.map((src) => (
                      <button key={src.id} type="button" className="pill" style={{ cursor: "pointer" }} onClick={() => setSelected(src)}>
                        ← {src.title}
                      </button>
                    ))}
                  </div>
                </div>
                {childDocs.length > 0 ? (
                  <div>
                    <h4 style={{ fontSize: 12, margin: "0 0 6px" }}>Sub-pages ({childDocs.length})</h4>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {childDocs.map((c) => (
                        <button key={c.id} type="button" className="pill" style={{ cursor: "pointer" }} onClick={() => setSelected(c)}>
                          ↳ {c.title}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div style={{ marginTop: 14 }}>
              <h4 style={{ fontSize: 12, margin: "0 0 6px" }}>Version History ({selected.versions.length})</h4>
              {selected.versions.map((v) => (
                <div key={v.version} className="health-row">
                  <span>v{v.version} · {v.summary} ({v.updatedBy})</span>
                  <span className="mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>{v.checksum.slice(0, 12)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="ws-empty" style={{ margin: "auto" }}>
            <Icon name="knowledge" size={24} />
            <h3>No knowledge document selected</h3>
            <p>Create versioned Markdown specs, nested sub-pages, and [[backlinks]] synced across UNRIFT.</p>
            <button type="button" className="btn btn-primary btn-sm" onClick={startCreate}>New document</button>
          </div>
        )}
      </div>
    </div>
  );
}
