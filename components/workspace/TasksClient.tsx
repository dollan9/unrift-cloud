"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { Priority, Project, Task, TaskStatus } from "@/lib/workspace/types";

const STATUSES: TaskStatus[] = ["backlog", "ready", "in_progress", "review", "verified", "done", "blocked", "cancelled"];
type ViewMode = "list" | "board" | "table" | "calendar" | "roadmap";

function statusPill(s: TaskStatus) {
  if (s === "done" || s === "verified") return "pill pill-success";
  if (s === "in_progress" || s === "review") return "pill pill-warning";
  if (s === "blocked") return "pill pill-danger";
  return "pill";
}

export function TasksClient({
  initialTasks,
  projects,
  openCreateInitially = false,
}: {
  initialTasks: Task[];
  projects: Project[];
  openCreateInitially?: boolean;
}) {
  const notify = useToast();
  const [tasks, setTasks] = useState(initialTasks);
  const [view, setView] = useState<ViewMode>("board");
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [creating, setCreating] = useState(openCreateInitially);
  const [selected, setSelected] = useState<Task | null>(null);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [priority, setPriority] = useState<Priority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [criteria, setCriteria] = useState("");
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [commentBody, setCommentBody] = useState("");

  async function refresh() {
    const res = await fetch("/api/workspace/tasks");
    if (res.ok) {
      const data = (await res.json()) as { tasks: Task[] };
      setTasks(data.tasks);
      if (selected) {
        const updated = data.tasks.find((t) => t.id === selected.id) ?? null;
        setSelected(updated);
      }
    }
  }

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !projectId) {
      notify({ kind: "error", title: "Select a project and enter a task title" });
      return;
    }
    const res = await fetch("/api/workspace/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId,
        title: title.trim(),
        description: desc.trim(),
        priority,
        dueDate: dueDate || null,
        acceptanceCriteria: criteria.split("\n").map((s) => s.trim()).filter(Boolean),
      }),
    });
    const data = (await res.json()) as { task?: Task; error?: string };
    if (!res.ok || !data.task) {
      notify({ kind: "error", title: "Create failed", message: data.error });
      return;
    }
    setTitle("");
    setDesc("");
    setCriteria("");
    setDueDate("");
    setCreating(false);
    await refresh();
    notify({ kind: "success", title: `Created ${data.task.key}` });
  }

  async function updateStatus(task: Task, status: TaskStatus) {
    const res = await fetch(`/api/workspace/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = (await res.json()) as { task?: Task; error?: string };
    if (!res.ok) {
      notify({ kind: "error", title: "Status update rejected", message: data.error });
      return;
    }
    await refresh();
  }

  async function claimOrRelease(task: Task) {
    const action = task.claim ? "release" : "claim";
    const res = await fetch(`/api/workspace/tasks/${task.id}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, assistantId: "owner", assistantName: "Owner" }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      notify({ kind: "error", title: "Lease conflict", message: data.error });
      return;
    }
    await refresh();
    notify({ kind: "success", title: action === "claim" ? `Claimed ${task.key}` : `Released ${task.key}` });
  }

  async function addEvidence(task: Task) {
    if (!evidenceSummary.trim()) return;
    const res = await fetch(`/api/workspace/tasks/${task.id}/evidence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary: evidenceSummary.trim(), passed: true }),
    });
    if (res.ok) {
      setEvidenceSummary("");
      await refresh();
      notify({ kind: "success", title: "Verification evidence recorded" });
    }
  }

  async function addComment(task: Task) {
    if (!commentBody.trim()) return;
    const res = await fetch(`/api/workspace/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment: commentBody.trim() }),
    });
    if (res.ok) {
      setCommentBody("");
      await refresh();
    }
  }

  const filtered = tasks.filter((t) => {
    if (projectFilter && t.projectId !== projectFilter) return false;
    if (search.trim() && !`${t.key} ${t.title} ${t.description}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id;

  return (
    <div>
      <div className="ws-toolbar">
        <div className="ws-tabs">
          {(["board", "list", "table", "calendar", "roadmap"] as ViewMode[]).map((v) => (
            <button key={v} type="button" className="ws-tab" data-active={view === v} onClick={() => setView(v)}>
              {v[0]!.toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        <input className="input" placeholder="Search tasks…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 200 }} />
        <select className="input" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
          <option value="">All projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: "auto" }} onClick={() => setCreating((v) => !v)}>
          <Icon name="plus" size={13} />
          New task
        </button>
      </div>

      {creating ? (
        <form onSubmit={createTask} className="ws-card" style={{ marginBottom: 14 }}>
          {projects.length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--warning)", margin: 0 }}>Create a project first before adding tasks.</p>
          ) : (
            <>
              <div className="ws-grid-3" style={{ marginBottom: 10 }}>
                <div className="field">
                  <label className="field-label">Project</label>
                  <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">Priority</label>
                  <select className="input" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">Due date</label>
                  <input type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                </div>
              </div>
              <div className="field" style={{ marginBottom: 8 }}>
                <label className="field-label">Title</label>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Fix upstream scan timeout" required />
              </div>
              <div className="field" style={{ marginBottom: 8 }}>
                <label className="field-label">Description</label>
                <textarea className="input" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 10 }}>
                <label className="field-label">Acceptance criteria (one per line)</label>
                <textarea className="input" rows={2} value={criteria} onChange={(e) => setCriteria(e.target.value)} placeholder="Tests pass&#10;No regressions" />
              </div>
              <button type="submit" className="btn btn-primary btn-sm">Create task</button>
            </>
          )}
        </form>
      ) : null}

      {view === "board" ? (
        <div className="ws-kanban">
          {(["backlog", "ready", "in_progress", "review", "verified", "done", "blocked"] as TaskStatus[]).map((col) => {
            const colTasks = filtered.filter((t) => t.status === col);
            return (
              <div key={col} className="ws-kanban-col">
                <div className="ws-kanban-col-head">
                  <span>{col.replace("_", " ").toUpperCase()}</span>
                  <span className="mono">{colTasks.length}</span>
                </div>
                {colTasks.map((t) => (
                  <div key={t.id} className="ws-issue-card" onClick={() => setSelected(t)}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-faint)" }}>
                      <span className="mono">{t.key}</span>
                      <span>{t.priority}</span>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 550 }}>{t.title}</div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-faint)" }}>
                      <span>{projectName(t.projectId)}</span>
                      {t.claim ? <span className="pill pill-accent">{t.claim.assistantName}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : null}

      {(view === "list" || view === "table" || view === "roadmap") ? (
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead>
              <tr><th>Key</th><th>Title</th><th>Project</th><th>Status</th><th>Priority</th><th>Due</th><th>Claim</th></tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: "center", color: "var(--text-faint)", padding: 28 }}>No tasks match this filter.</td></tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} style={{ cursor: "pointer" }} onClick={() => setSelected(t)}>
                    <td className="mono">{t.key}</td>
                    <td style={{ fontWeight: 500 }}>{t.title}</td>
                    <td>{projectName(t.projectId)}</td>
                    <td><span className={statusPill(t.status)}>{t.status.replace("_", " ")}</span></td>
                    <td><span className="pill">{t.priority}</span></td>
                    <td className="mono">{t.dueDate ?? "—"}</td>
                    <td>{t.claim ? t.claim.assistantName : "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {view === "calendar" ? (
        <div className="ws-card">
          <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Dated tasks</h3>
          {filtered.filter((t) => t.dueDate).length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No tasks have due dates assigned yet.</p>
          ) : (
            filtered.filter((t) => t.dueDate).map((t) => (
              <div key={t.id} className="health-row" onClick={() => setSelected(t)} style={{ cursor: "pointer" }}>
                <span className="mono">{t.dueDate}</span>
                <span style={{ flex: 1, marginLeft: 12 }}>{t.key} · {t.title}</span>
                <span className={statusPill(t.status)}>{t.status}</span>
              </div>
            ))
          )}
        </div>
      ) : null}

      {selected ? (
        <div className="ws-card" style={{ marginTop: 14 }}>
          <div className="ws-card-head">
            <h3 className="ws-card-title"><span className="mono">{selected.key}</span> · {selected.title}</h3>
            <button type="button" className="icon-button" onClick={() => setSelected(null)} aria-label="Close detail"><Icon name="close" size={14} /></button>
          </div>
          <div className="ws-toolbar">
            <select className="input" value={selected.status} onChange={(e) => void updateStatus(selected, e.target.value as TaskStatus)}>
              {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void claimOrRelease(selected)}>
              {selected.claim ? "Release lease" : "Claim lease"}
            </button>
            <span className="mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>v{selected.version}</span>
          </div>
          {selected.description ? <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{selected.description}</p> : null}
          <div className="ws-grid-2">
            <div>
              <h4 style={{ fontSize: 12, margin: "0 0 6px" }}>Verification Evidence ({selected.evidence.length})</h4>
              {selected.evidence.map((ev) => (
                <div key={ev.id} className="health-row">
                  <span>{ev.summary}</span>
                  <span className={ev.passed ? "pill pill-success" : "pill pill-danger"}>{ev.passed ? "PASS" : "FAIL"}</span>
                </div>
              ))}
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <input className="input" placeholder="Record test / verification evidence…" value={evidenceSummary} onChange={(e) => setEvidenceSummary(e.target.value)} style={{ flex: 1 }} />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void addEvidence(selected)}>Verify</button>
              </div>
            </div>
            <div>
              <h4 style={{ fontSize: 12, margin: "0 0 6px" }}>Comments ({selected.comments.length})</h4>
              {selected.comments.map((c) => (
                <div key={c.id} className="health-row" style={{ flexDirection: "column", gap: 2 }}>
                  <strong style={{ fontSize: 11.5 }}>{c.authorName}</strong>
                  <span style={{ fontSize: 12.5 }}>{c.body}</span>
                </div>
              ))}
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <input className="input" placeholder="Add comment…" value={commentBody} onChange={(e) => setCommentBody(e.target.value)} style={{ flex: 1 }} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void addComment(selected)}>Post</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
