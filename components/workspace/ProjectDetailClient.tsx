"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { CopyButton } from "@/components/ui/CopyButton";
import { useToast } from "@/components/ui/Toast";
import type {
  ArtifactRecord,
  Checkpoint,
  Handoff,
  KnowledgeDoc,
  Milestone,
  Project,
  ProjectContextBundle,
  Task,
} from "@/lib/workspace/types";

type Tab = "overview" | "tasks" | "handoffs" | "artifacts" | "context";

export function ProjectDetailClient({
  project,
  initialTasks,
  initialMilestones,
  initialDocs,
  initialCheckpoints,
  initialHandoffs,
  initialArtifacts,
  initialContext,
}: {
  project: Project;
  initialTasks: Task[];
  initialMilestones: Milestone[];
  initialDocs: KnowledgeDoc[];
  initialCheckpoints: Checkpoint[];
  initialHandoffs: Handoff[];
  initialArtifacts: ArtifactRecord[];
  initialContext: ProjectContextBundle;
}) {
  const notify = useToast();
  const [tab, setTab] = useState<Tab>("overview");
  const [tasks, setTasks] = useState(initialTasks);
  const [checkpoints, setCheckpoints] = useState(initialCheckpoints);
  const [handoffs, setHandoffs] = useState(initialHandoffs);
  const [context, setContext] = useState(initialContext);
  const [cpLabel, setCpLabel] = useState("");
  const [cpSummary, setCpSummary] = useState("");
  const [hofState, setHofState] = useState("");
  const [hofNext, setHofNext] = useState("");
  const [taskTitle, setTaskTitle] = useState("");

  async function refreshContext() {
    const res = await fetch(`/api/workspace/projects/${project.id}/context`);
    if (res.ok) {
      const data = (await res.json()) as { context: ProjectContextBundle };
      setContext(data.context);
    }
  }

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    const res = await fetch("/api/workspace/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: taskTitle.trim() }),
    });
    if (res.ok) {
      const { task } = (await res.json()) as { task: Task };
      setTasks((prev) => [task, ...prev]);
      setTaskTitle("");
      void refreshContext();
      notify({ kind: "success", title: `Created ${task.key}` });
    }
  }

  async function createCheckpoint(e: React.FormEvent) {
    e.preventDefault();
    if (!cpLabel.trim()) return;
    const res = await fetch("/api/workspace/continuity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "checkpoint",
        projectId: project.id,
        label: cpLabel.trim(),
        summary: cpSummary.trim(),
        verificationPassed: true,
      }),
    });
    if (res.ok) {
      const { checkpoint } = (await res.json()) as { checkpoint: Checkpoint };
      setCheckpoints((prev) => [checkpoint, ...prev]);
      setCpLabel("");
      setCpSummary("");
      void refreshContext();
      notify({ kind: "success", title: "Checkpoint saved" });
    }
  }

  async function createHandoff(e: React.FormEvent) {
    e.preventDefault();
    if (!hofState.trim()) return;
    const res = await fetch("/api/workspace/continuity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        sourceAssistant: "Owner / Web",
        currentState: hofState.trim(),
        completedActions: tasks.filter((t) => t.status === "done" || t.status === "verified").map((t) => `${t.key}: ${t.title}`),
        nextSteps: hofNext.split("\n").map((s) => s.trim()).filter(Boolean),
      }),
    });
    if (res.ok) {
      const { handoff } = (await res.json()) as { handoff: Handoff };
      setHandoffs((prev) => [handoff, ...prev]);
      setHofState("");
      setHofNext("");
      void refreshContext();
      notify({ kind: "success", title: `Handoff v${handoff.version} created` });
    }
  }

  return (
    <div>
      <div className="ws-crumbs">
        <Link href="/projects">Projects</Link>
        <span>/</span>
        <span>{project.name}</span>
      </div>

      <div className="ws-toolbar">
        <div className="ws-tabs">
          {(["overview", "tasks", "handoffs", "artifacts", "context"] as Tab[]).map((t) => (
            <button key={t} type="button" className="ws-tab" data-active={tab === t} onClick={() => setTab(t)}>
              {t === "handoffs" ? "Checkpoints & Handoffs" : t === "context" ? "AI Context Pack" : t[0]!.toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
        <span className="pill" style={{ marginLeft: "auto" }}>ID: <span className="mono">{project.id}</span></span>
      </div>

      {tab === "overview" ? (
        <div className="ws-grid-2">
          <div className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 8 }}>Objective & Requirements</h3>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 0 }}>
              {project.objective || project.description || "No objective recorded yet."}
            </p>
            {project.requirements.length ? (
              <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12.5, color: "var(--text-secondary)" }}>
                {project.requirements.map((r, idx) => <li key={idx}>{r}</li>)}
              </ul>
            ) : null}
          </div>
          <div className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 8 }}>Status Snapshot</h3>
            <div className="health-row"><span>Tasks</span><span className="mono">{tasks.length}</span></div>
            <div className="health-row"><span>Milestones</span><span className="mono">{initialMilestones.length}</span></div>
            <div className="health-row"><span>Knowledge docs</span><span className="mono">{initialDocs.length}</span></div>
            <div className="health-row"><span>Checkpoints</span><span className="mono">{checkpoints.length}</span></div>
            <div className="health-row"><span>Handoffs</span><span className="mono">{handoffs.length}</span></div>
            <div className="health-row"><span>Artifacts</span><span className="mono">{initialArtifacts.length}</span></div>
          </div>
        </div>
      ) : null}

      {tab === "tasks" ? (
        <div>
          <form onSubmit={createTask} className="ws-toolbar">
            <input className="input" placeholder="Quick add task…" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} style={{ flex: 1, maxWidth: 420 }} />
            <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Add task</button>
          </form>
          <div className="ws-table-wrap">
            <table className="ws-table">
              <thead><tr><th>Key</th><th>Title</th><th>Status</th><th>Priority</th><th>Claim</th></tr></thead>
              <tbody>
                {tasks.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: "center", color: "var(--text-faint)", padding: 24 }}>No tasks yet.</td></tr>
                ) : (
                  tasks.map((t) => (
                    <tr key={t.id}>
                      <td className="mono">{t.key}</td>
                      <td>{t.title}</td>
                      <td><span className="pill">{t.status.replace("_", " ")}</span></td>
                      <td><span className="pill">{t.priority}</span></td>
                      <td>{t.claim ? t.claim.assistantName : "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "handoffs" ? (
        <div className="ws-grid-2">
          <div className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Checkpoints ({checkpoints.length})</h3>
            <form onSubmit={createCheckpoint} style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
              <input className="input" placeholder="Checkpoint label" value={cpLabel} onChange={(e) => setCpLabel(e.target.value)} />
              <textarea className="input" rows={2} placeholder="Verified state summary" value={cpSummary} onChange={(e) => setCpSummary(e.target.value)} />
              <button type="submit" className="btn btn-primary btn-sm">Save checkpoint</button>
            </form>
            {checkpoints.map((cp) => (
              <div key={cp.id} className="health-row">
                <div>
                  <div style={{ fontWeight: 550 }}>{cp.label}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{cp.summary}</div>
                </div>
                <span className={cp.verificationPassed ? "pill pill-success" : "pill"}>{cp.verificationPassed ? "verified" : "saved"}</span>
              </div>
            ))}
          </div>

          <div className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Cross-Assistant Handoffs ({handoffs.length})</h3>
            <form onSubmit={createHandoff} style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
              <textarea className="input" rows={2} placeholder="Current state & what was done" value={hofState} onChange={(e) => setHofState(e.target.value)} />
              <textarea className="input" rows={2} placeholder="Next steps (one per line)" value={hofNext} onChange={(e) => setHofNext(e.target.value)} />
              <button type="submit" className="btn btn-primary btn-sm">Create handoff</button>
            </form>
            {handoffs.map((h) => (
              <div key={h.id} className="health-row" style={{ flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
                  <strong>v{h.version} · {h.sourceAssistant}</strong>
                  <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)" }}>{h.id}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{h.currentState}</div>
                {h.nextSteps.length ? (
                  <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>Next: {h.nextSteps.join(" → ")}</div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "artifacts" ? (
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead><tr><th>Name</th><th>Location</th><th>Path / URL</th><th>Checksum</th></tr></thead>
            <tbody>
              {initialArtifacts.length === 0 ? (
                <tr><td colSpan={4} style={{ textAlign: "center", color: "var(--text-faint)", padding: 24 }}>No artifacts registered yet.</td></tr>
              ) : (
                initialArtifacts.map((a) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td><span className="pill">{a.location}</span></td>
                    <td className="mono" style={{ fontSize: 11.5 }}>{a.pathOrUrl}</td>
                    <td className="mono" style={{ fontSize: 11.5 }}>{a.checksum ? a.checksum.slice(0, 12) : "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === "context" ? (
        <div className="ws-card">
          <div className="ws-card-head">
            <h3 className="ws-card-title">Machine-Readable Continuation Bundle (~{context.tokenEstimate} tokens)</h3>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshContext()}>Refresh</button>
              <CopyButton value={JSON.stringify(context, null, 2)} label="project context bundle" />
            </div>
          </div>
          <p style={{ fontSize: 12.5, color: "var(--text-faint)", marginTop: 0 }}>
            Next recommended action: <strong style={{ color: "var(--text)" }}>{context.nextRecommendedAction}</strong>
          </p>
          <pre className="mono" style={{ fontSize: 11.5, background: "var(--bg-subtle)", padding: 12, borderRadius: "var(--radius-md)", overflowX: "auto", maxHeight: 440, border: "1px solid var(--border)" }}>
            {JSON.stringify(context, null, 2)}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
