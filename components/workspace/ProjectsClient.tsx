"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { Priority, Project } from "@/lib/workspace/types";

export function ProjectsClient({
  initialProjects,
  openCreateInitially = false,
}: {
  initialProjects: Project[];
  openCreateInitially?: boolean;
}) {
  const notify = useToast();
  const [projects, setProjects] = useState(initialProjects);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(openCreateInitially);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [objective, setObjective] = useState("");
  const [requirements, setRequirements] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");

  async function refresh(includeArchived = showArchived) {
    const res = await fetch(`/api/workspace/projects?archived=${includeArchived}`);
    if (res.ok) {
      const data = (await res.json()) as { projects: Project[] };
      setProjects(data.projects);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/workspace/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          objective: objective.trim(),
          requirements: requirements.split("\n").map((s) => s.trim()).filter(Boolean),
          priority,
        }),
      });
      const data = (await res.json()) as { project?: Project; error?: string };
      if (!res.ok || !data.project) {
        notify({ kind: "error", title: "Could not create project", message: data.error });
        return;
      }
      setName("");
      setObjective("");
      setRequirements("");
      setCreating(false);
      await refresh();
      notify({ kind: "success", title: "Project created", message: data.project.name });
    } finally {
      setSaving(false);
    }
  }

  async function toggleFavorite(p: Project) {
    await fetch(`/api/workspace/projects/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorite: !p.favorite }),
    });
    await refresh();
  }

  async function toggleArchive(p: Project) {
    await fetch(`/api/workspace/projects/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: !p.archived }),
    });
    await refresh();
    notify({ kind: "info", title: p.archived ? "Project restored" : "Project archived" });
  }

  const filtered = projects.filter((p) =>
    `${p.name} ${p.objective} ${p.description} ${p.tags.join(" ")}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div>
      <div className="ws-toolbar">
        <input
          className="input"
          placeholder="Filter projects…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 240 }}
        />
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--text-muted)" }}>
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => {
              setShowArchived(e.target.checked);
              void refresh(e.target.checked);
            }}
          />
          Show archived
        </label>
        <div style={{ marginLeft: "auto" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating((v) => !v)}>
            <Icon name="plus" size={13} />
            {creating ? "Close" : "New project"}
          </button>
        </div>
      </div>

      {creating ? (
        <form onSubmit={handleCreate} className="ws-card" style={{ marginBottom: 14 }}>
          <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Create project</h3>
          <div className="ws-grid-2" style={{ marginBottom: 10 }}>
            <div className="field">
              <label className="field-label" htmlFor="prj-name">Name</label>
              <input id="prj-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Website relaunch" required />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prj-priority">Priority</label>
              <select id="prj-priority" className="input" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginBottom: 10 }}>
            <label className="field-label" htmlFor="prj-obj">Objective</label>
            <input id="prj-obj" className="input" value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="Clear, measurable outcome for this project" />
          </div>
          <div className="field" style={{ marginBottom: 12 }}>
            <label className="field-label" htmlFor="prj-req">Requirements (one per line)</label>
            <textarea id="prj-req" className="input" rows={3} value={requirements} onChange={(e) => setRequirements(e.target.value)} placeholder="Sub-second load times&#10;Cross-assistant handoff support" />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
            {saving ? "Creating…" : "Create project"}
          </button>
        </form>
      ) : null}

      {filtered.length === 0 ? (
        <div className="ws-empty">
          <Icon name="projects" size={24} />
          <h3>No projects found</h3>
          <p>Create a project to organize tasks, milestones, specs, checkpoints, handoffs, and a dedicated coordination channel.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>New project</button>
        </div>
      ) : (
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Requirements</th>
                <th>Version</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/projects/${p.id}`} style={{ fontWeight: 550, color: "var(--text)", textDecoration: "none" }}>
                      {p.name}
                    </Link>
                    {p.objective ? <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{p.objective}</div> : null}
                  </td>
                  <td><span className={p.status === "active" ? "pill pill-success" : "pill"}>{p.status}</span></td>
                  <td><span className="pill">{p.priority}</span></td>
                  <td className="mono">{p.requirements.length}</td>
                  <td className="mono">v{p.version}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button type="button" className="icon-button" onClick={() => void toggleFavorite(p)} title="Toggle favorite">
                      <Icon name="star" size={14} style={{ color: p.favorite ? "var(--accent)" : undefined }} />
                    </button>
                    <button type="button" className="icon-button" onClick={() => void toggleArchive(p)} title={p.archived ? "Restore" : "Archive"}>
                      <Icon name="archive" size={14} />
                    </button>
                    <Link href={`/projects/${p.id}`} className="btn btn-secondary btn-sm" style={{ marginLeft: 6 }}>Open</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
