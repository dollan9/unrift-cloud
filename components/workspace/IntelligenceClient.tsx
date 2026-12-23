"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { IntelligenceItem, IntelligenceKind, Project, RulePrecedence } from "@/lib/workspace/types";

export function IntelligenceClient({
  initialItems,
  projects,
  defaultKind,
  allowedKinds,
}: {
  initialItems: IntelligenceItem[];
  projects: Project[];
  defaultKind: IntelligenceKind;
  allowedKinds: IntelligenceKind[];
}) {
  const notify = useToast();
  const [items, setItems] = useState(initialItems);
  const [search, setSearch] = useState("");
  const [showSuperseded, setShowSuperseded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [superseding, setSuperseding] = useState<IntelligenceItem | null>(null);
  const [kind, setKind] = useState<IntelligenceKind>(defaultKind);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [projectId, setProjectId] = useState("");
  const [precedence, setPrecedence] = useState<RulePrecedence>("contextual");
  const [preventionFix, setPreventionFix] = useState("");

  async function refresh(includeSuperseded = showSuperseded) {
    const res = await fetch(`/api/workspace/knowledge?superseded=${includeSuperseded}`);
    if (res.ok) {
      const data = (await res.json()) as { intelligence: IntelligenceItem[] };
      setItems(data.intelligence.filter((i) => allowedKinds.includes(i.kind)));
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const payload = superseding
      ? {
          action: "supersede",
          priorId: superseding.id,
          title: title.trim(),
          content: content.trim(),
          preventionFix: preventionFix.trim() || undefined,
        }
      : {
          kind,
          title: title.trim(),
          content: content.trim(),
          scope: projectId ? "project" : "global",
          projectId: projectId || null,
          precedence: kind === "rule" ? precedence : undefined,
          verification: "verified",
          preventionFix: preventionFix.trim() || null,
        };
    const res = await fetch("/api/workspace/knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setTitle("");
      setContent("");
      setPreventionFix("");
      setCreating(false);
      setSuperseding(null);
      await refresh();
      notify({ kind: "success", title: superseding ? "Record corrected & superseded" : "Saved to UNRIFT intelligence" });
    }
  }

  const filtered = items.filter((i) => {
    if (!showSuperseded && i.verification === "superseded") return false;
    if (!search.trim()) return true;
    return `${i.title} ${i.content} ${i.summary} ${i.tags.join(" ")}`.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div>
      <div className="ws-toolbar">
        <input className="input" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--text-muted)" }}>
          <input
            type="checkbox"
            checked={showSuperseded}
            onChange={(e) => {
              setShowSuperseded(e.target.checked);
              void refresh(e.target.checked);
            }}
          />
          Show superseded
        </label>
        <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: "auto" }} onClick={() => { setSuperseding(null); setCreating((v) => !v); }}>
          <Icon name="plus" size={13} /> New {defaultKind}
        </button>
      </div>

      {creating || superseding ? (
        <form onSubmit={submit} className="ws-card" style={{ marginBottom: 14 }}>
          <h3 className="ws-card-title" style={{ marginBottom: 10 }}>
            {superseding ? `Correct & supersede: ${superseding.title}` : `Add ${defaultKind}`}
          </h3>
          <div className="ws-grid-3" style={{ marginBottom: 8 }}>
            {!superseding && allowedKinds.length > 1 ? (
              <select className="input" value={kind} onChange={(e) => setKind(e.target.value as IntelligenceKind)}>
                {allowedKinds.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            ) : null}
            {!superseding ? (
              <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Global permanent</option>
                {projects.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
              </select>
            ) : null}
            {kind === "rule" && !superseding ? (
              <select className="input" value={precedence} onChange={(e) => setPrecedence(e.target.value as RulePrecedence)}>
                <option value="strict">strict</option>
                <option value="contextual">contextual</option>
                <option value="advisory">advisory</option>
              </select>
            ) : null}
          </div>
          <div className="field" style={{ marginBottom: 8 }}>
            <input className="input" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="field" style={{ marginBottom: 8 }}>
            <textarea className="input" rows={3} placeholder="Verified content, solution, or rule definition…" value={content} onChange={(e) => setContent(e.target.value)} required />
          </div>
          {(kind === "mistake" || kind === "lesson" || superseding?.kind === "mistake") ? (
            <div className="field" style={{ marginBottom: 8 }}>
              <input className="input" placeholder="Verified prevention fix" value={preventionFix} onChange={(e) => setPreventionFix(e.target.value)} />
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" className="btn btn-primary btn-sm">{superseding ? "Save correction" : "Save"}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setCreating(false); setSuperseding(null); }}>Cancel</button>
          </div>
        </form>
      ) : null}

      {filtered.length === 0 ? (
        <div className="ws-empty">
          <Icon name="brain" size={24} />
          <h3>No {defaultKind} records yet</h3>
          <p>Reusable intelligence saved here is scoped, versioned, and retrievable by compatible AI assistants via the UNRIFT Gateway.</p>
        </div>
      ) : (
        <div className="ws-grid">
          {filtered.map((item) => (
            <article key={item.id} className="ws-card">
              <div className="ws-card-head">
                <div>
                  <h3 className="ws-card-title">{item.title}</h3>
                  <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 2 }}>
                    {item.kind} · {item.scope}{item.precedence ? ` · ${item.precedence}` : ""} · provenance: {item.provenance}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span className={item.verification === "verified" ? "pill pill-success" : item.verification === "superseded" ? "pill pill-warning" : "pill"}>
                    {item.verification}
                  </span>
                  {item.verification !== "superseded" ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSuperseding(item);
                        setTitle(item.title);
                        setContent(item.content);
                        setPreventionFix(item.preventionFix ?? "");
                      }}
                    >
                      Correct / supersede
                    </button>
                  ) : null}
                </div>
              </div>
              <p style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: 0, whiteSpace: "pre-wrap" }}>{item.content}</p>
              {item.preventionFix ? (
                <div style={{ marginTop: 8, fontSize: 12, color: "var(--success)" }}>
                  <strong>Verified fix:</strong> {item.preventionFix}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
