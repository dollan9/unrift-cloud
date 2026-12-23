"use client";

import { useMemo, useState } from "react";

interface GraphNode { id: string; label: string; kind: string; projectId: string | null }
interface GraphEdge { from: string; to: string; label: string }

const KIND_COLOR: Record<string, string> = {
  project: "var(--accent)",
  task: "var(--success)",
  doc: "var(--text-secondary)",
  handoff: "var(--warning)",
};

export function UniverseClient({ nodes, edges }: { nodes: GraphNode[]; edges: GraphEdge[] }) {
  const [filter, setFilter] = useState("all");
  const visibleNodes = useMemo(
    () => (filter === "all" ? nodes : nodes.filter((n) => n.kind === filter)),
    [nodes, filter],
  );
  const pos = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const cx = 420;
    const cy = 220;
    const rx = Math.min(340, 110 + visibleNodes.length * 10);
    const ry = Math.min(180, 80 + visibleNodes.length * 6);
    visibleNodes.forEach((n, idx) => {
      const angle = (idx / Math.max(1, visibleNodes.length)) * Math.PI * 2;
      map.set(n.id, { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry });
    });
    return map;
  }, [visibleNodes]);

  if (nodes.length === 0) {
    return (
      <div className="ws-empty">
        <h3>Universe graph is empty</h3>
        <p>Create projects, tasks, documents, intelligence items, or handoffs to visualize their real relationships.</p>
      </div>
    );
  }

  const kinds = Array.from(new Set(nodes.map((n) => n.kind)));

  return (
    <div className="ws-card">
      <div className="ws-toolbar">
        <button type="button" className="ws-tab" data-active={filter === "all"} onClick={() => setFilter("all")}>All ({nodes.length})</button>
        {kinds.map((k) => (
          <button key={k} type="button" className="ws-tab" data-active={filter === k} onClick={() => setFilter(k)}>
            {k} ({nodes.filter((n) => n.kind === k).length})
          </button>
        ))}
      </div>
      <svg viewBox="0 0 840 440" style={{ width: "100%", height: 420, background: "var(--bg-subtle)", borderRadius: "var(--radius-md)", border: "1px solid var(--border)" }}>
        {edges.map((e, i) => {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          if (!a || !b) return null;
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--border-strong)" strokeWidth={1.2} />;
        })}
        {visibleNodes.map((n) => {
          const p = pos.get(n.id);
          if (!p) return null;
          return (
            <g key={n.id} transform={`translate(${p.x},${p.y})`}>
              <circle r={n.kind === "project" ? 9 : 6} fill={KIND_COLOR[n.kind] ?? "var(--text-muted)"} />
              <text y={-12} textAnchor="middle" fontSize={10} fill="var(--text-secondary)">{n.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
