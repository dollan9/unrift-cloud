"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { Priority, Project, Task, TaskStatus } from "@/lib/workspace/types";

const STATUSES: TaskStatus[] = ["backlog", "ready", "in_progress", "review", "verified", "done", "blocked", "cancelled"];
type ViewMode = "list" | "board" | "table" | "calendar" | "roadmap";

const TASK_TEMPLATES = [
  { label: "Bug Fix", title: "Fix: ", desc: "Root cause:\n\nFix summary:", criteria: "Regression test passes\nRoot cause verified" },
  { label: "Feature", title: "Implement: ", desc: "Scope & acceptance notes:", criteria: "Unit & integration tests pass\nUI verified in dark & light mode" },
  { label: "RFC / Audit", title: "Audit: ", desc: "Hypothesis & evidence plan:", criteria: "Baseline measured\nFindings documented" },
];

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
  const [bulkIds, setBulkIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<TaskStatus>("ready");

  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [priority, setPriority] = useState<Priority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [criteria, setCriteria] = useState("");
  const [dependencyIds, setDependencyIds] = useState<string[]>([]);
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [commentBody, setCommentBody] = useState("");

  // Linear-style keyboard shortcuts: 'c' to create task, 'Escape' to close panel/form
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      if (e.key === "c" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setCreating(true);
      } else if (e.key === "Escape") {
        setCreating(false);
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function refresh() {
    const res = await fetch("/api/workspace/tasks");
    if (res.ok) {
      const data = (await res.json()) as { tasks: Task[] };
      setTasks(data.tasks);
      if (selected) {
        setSelected(data.tasks.find((t) => t.id === selected.id) ?? null);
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
        dependencyIds,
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
    setDependencyIds([]);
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

  async function applyBulkStatus() {
    if (!bulkIds.length) return;
    await Promise.all(
      bulkIds.map((id) =>
        fetch(`/api/workspace/tasks/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: bulkStatus }),
        }),
      ),
    );
    setBulkIds([]);
    await refresh();
    notify({ kind: "success", title: `Updated ${bulkIds.length} task(s) to ${bulkStatus}` });
  }

  async function deleteTask(task: Task) {
    const res = await fetch(`/api/workspace/tasks/${task.id}`, { method: "DELETE" });
    if (res.ok) {
      setSelected(null);
      await refresh();
      notify({ kind: "success", title: `Deleted ${task.key}` });
    }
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
  const toggleBulk = (id: string) => setBulkIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <div>
      <div className="ws-toolbar" style={{ flexWrap: "wrap" }}>
        <div className="ws-tabs">
          {(["board", "list", "table", "calendar", "roadmap"] as ViewMode[]).map((v) => (
            <button key={v} type="button" className="ws-tab" data-active={view === v} onClick={() => setView(v)}>
              {v[0]!.toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        <input className="input" placeholder="Search tasks…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 190 }} />
        <select className="input" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
          <option value="">All projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {bulkIds.length > 0 ? (
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span className="pill pill-accent">{bulkIds.length} selected</span>
            <select className="input" value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value as TaskStatus)}>
              {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void applyBulkStatus()}>Apply</button>
          </div>
        ) : null}
        <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: "auto" }} onClick={() => setCreating((v) => !v)} title="Shortcut: C">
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
              <div style={{ display: "flex", gap: 6, marginBottom: 10, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>Templates:</span>
                {TASK_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setTitle(tpl.title);
                      setDesc(tpl.desc);
                      setCriteria(tpl.criteria);
                    }}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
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
              <div className="ws-grid-2" style={{ marginBottom: 10 }}>
                <div className="field">
                  <label className="field-label">Acceptance criteria (one per line)</label>
                  <textarea className="input" rows={2} value={criteria} onChange={(e) => setCriteria(e.target.value)} placeholder="Tests pass&#10;No regressions" />
                </div>
                <div className="field">
                  <label className="field-label">Blocked by dependency (optional)</label>
                  <select
                    className="input"
                    value={dependencyIds[0] ?? ""}
                    onChange={(e) => setDependencyIds(e.target.value ? [e.target.value] : [])}
                  >
                    <option value="">None</option>
                    {tasks.filter((t) => t.projectId === projectId).map((t) => (
                      <option key={t.id} value={t.id}>{t.key} · {t.title}</option>
                    ))}
                  </select>
                </div>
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
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-faint)", gap: 4, flexWrap: "wrap" }}>
                      <span>{projectName(t.projectId)}</span>
                      {t.dependencyIds.length > 0 ? <span className="pill pill-warning">{t.dependencyIds.length} dep</span> : null}
                      {t.claim ? <span className="pill pill-accent">{t.claim.assistantName}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : null}

      {(view === "list" || view === "table") ? (
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead>
              <tr><th style={{ width: 28 }}></th><th>Key</th><th>Title</th><th>Project</th><th>Status</th><th>Priority</th><th>Deps</th><th>Due</th><th>Claim</th></tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign: "center", color: "var(--text-faint)", padding: 28 }}>No tasks match this filter.</td></tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} style={{ cursor: "pointer" }} onClick={() => setSelected(t)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={bulkIds.includes(t.id)} onChange={() => toggleBulk(t.id)} aria-label={`Select ${t.key}`} />
                    </td>
                    <td className="mono">{t.key}</td>
                    <td style={{ fontWeight: 500 }}>{t.title}</td>
                    <td>{projectName(t.projectId)}</td>
                    <td><span className={statusPill(t.status)}>{t.status.replace("_", " ")}</span></td>
                    <td><span className="pill">{t.priority}</span></td>
                    <td className="mono">{t.dependencyIds.length || "—"}</td>
                    <td className="mono">{t.dueDate ?? "—"}</td>
                    <td>{t.claim ? t.claim.assistantName : "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {view === "roadmap" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {projects
            .filter((p) => !projectFilter || p.id === projectFilter)
            .map((p) => {
              const pTasks = filtered.filter((t) => t.projectId === p.id);
              const done = pTasks.filter((t) => t.status === "done" || t.status === "verified").length;
              const pct = pTasks.length ? Math.round((done / pTasks.length) * 100) : 0;
              return (
                <div key={p.id} className="ws-card">
                  <div className="ws-card-head">
                    <div>
                      <strong>{p.name}</strong>
                      <span style={{ fontSize: 12, color: "var(--text-faint)", marginLeft: 8 }}>{done}/{pTasks.length} completed ({pct}%)</span>
                    </div>
                    <span className="pill">{p.priority}</span>
                  </div>
                  <div style={{ height: 6, background: "var(--bg-subtle)", borderRadius: 4, overflow: "hidden", marginBottom: 10 }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: pct === 100 ? "var(--success)" : "var(--accent)" }} />
                  </div>
                  {pTasks.length === 0 ? (
                    <p style={{ fontSize: 12, color: "var(--text-faint)", margin: 0 }}>No tasks in this project yet.</p>
                  ) : (
                    pTasks.map((t) => (
                      <div key={t.id} className="health-row" style={{ cursor: "pointer" }} onClick={() => setSelected(t)}>
                        <span className="mono" style={{ minWidth: 72 }}>{t.key}</span>
                        <span style={{ flex: 1 }}>{t.title}</span>
                        <span className="mono" style={{ fontSize: 11, color: "var(--text-faint)", marginRight: 8 }}>{t.dueDate ?? "Unscheduled"}</span>
                        <span className={statusPill(t.status)}>{t.status.replace("_", " ")}</span>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
        </div>
      ) : null}

      {view === "calendar" ? (
        <div className="ws-card">
          <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Dated tasks</h3>
          {filtered.filter((t) => t.dueDate).length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No tasks have due dates assigned yet.</p>
          ) : (
            filtered
              .filter((t) => t.dueDate)
              .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
              .map((t) => (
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
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deleteTask(selected)}>Delete</button>
            <span className="mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>v{selected.version}</span>
          </div>
          {selected.dependencyIds.length > 0 ? (
            <div style={{ fontSize: 12, marginBottom: 8, color: "var(--warning)" }}>
              Dependencies: {selected.dependencyIds.map((depId) => tasks.find((t) => t.id === depId)?.key ?? depId).join(", ")}
            </div>
          ) : null}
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
