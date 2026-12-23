"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import { CopyButton } from "@/components/ui/CopyButton";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { CAPABILITY_LABELS, getAgentPlatform } from "@/lib/agents/providers";
import type {
  AgentActivityEvent,
  AgentBrowserSessionRecord,
  AgentExecutionInstance,
  AgentMessageKind,
  AgentMessageRecord,
  AgentPrivateMemory,
  AgentRecord,
  ProvisionedAgentResult,
} from "@/lib/agents/types";
import { ALL_WORKSPACE_SCOPES } from "@/lib/connections/permissions";
import type { Handoff, IntelligenceItem, PermissionProfile, Project, Task } from "@/lib/workspace/types";

type ProfileTab =
  | "overview"
  | "tasks"
  | "projects"
  | "memory"
  | "knowledge"
  | "skills"
  | "communication"
  | "activity"
  | "permissions"
  | "connection";

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  return iso.slice(0, 16).replace("T", " ") + " UTC";
}

export function AgentProfileClient({
  initialAgent,
  initialConnection,
  tasks,
  assignedProjects,
  allProjects,
  initialMemories,
  sharedIntelligence,
  knowledgeContributions,
  skills,
  handoffs,
  executions,
  initialActivity,
  initialMessages,
  initialBrowserSessions,
  locality,
  baseUrl,
  isOwner,
}: {
  initialAgent: AgentRecord;
  initialConnection: { id: string; tokenPrefix: string | null; tokenExpiresAt: string | null; requestCount: number; errorCount: number; lastOp: string | null } | null;
  tasks: Task[];
  assignedProjects: Project[];
  allProjects: Array<{ id: string; name: string }>;
  initialMemories: AgentPrivateMemory[];
  sharedIntelligence: IntelligenceItem[];
  knowledgeContributions: IntelligenceItem[];
  skills: IntelligenceItem[];
  handoffs: Handoff[];
  executions: AgentExecutionInstance[];
  initialActivity: AgentActivityEvent[];
  initialMessages: AgentMessageRecord[];
  initialBrowserSessions: AgentBrowserSessionRecord[];
  locality: { cloud: number; synced: number; localOnly: number };
  baseUrl: string;
  isOwner: boolean;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [agent, setAgent] = useState<AgentRecord>(initialAgent);
  const [memories, setMemories] = useState<AgentPrivateMemory[]>(initialMemories);
  const [messages, setMessages] = useState<AgentMessageRecord[]>(initialMessages);
  const [activity, setActivity] = useState<AgentActivityEvent[]>(initialActivity);
  const [sessions, setSessions] = useState<AgentBrowserSessionRecord[]>(initialBrowserSessions);
  const [tab, setTab] = useState<ProfileTab>("overview");

  // Edit profile modal
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState(agent.name);
  const [editRole, setEditRole] = useState(agent.role);
  const [editDesc, setEditDesc] = useState(agent.description);
  const [editModel, setEditModel] = useState(agent.modelName ?? "");
  const [editExternal, setEditExternal] = useState(agent.externalAgentId ?? "");

  // Private memory form
  const [memTitle, setMemTitle] = useState("");
  const [memContent, setMemContent] = useState("");

  // Message form
  const [msgKind, setMsgKind] = useState<AgentMessageKind>("message");
  const [msgSubject, setMsgSubject] = useState("");
  const [msgBody, setMsgBody] = useState("");

  // Permissions state
  const [permProfile, setPermProfile] = useState<PermissionProfile>(agent.permissionProfile);
  const [permScopes, setPermScopes] = useState<string[]>(agent.scopes);
  const [allProj, setAllProj] = useState<boolean>(agent.allowedProjectIds === null);
  const [projIds, setProjIds] = useState<string[]>(agent.allowedProjectIds ?? []);

  // Rotated credentials modal
  const [rotated, setRotated] = useState<ProvisionedAgentResult | null>(null);

  const platform = getAgentPlatform(agent.platformId);

  async function reloadProfile() {
    const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}`, { cache: "no-store" });
    if (!res.ok) return;
    const json = await res.json();
    if (json.agent) setAgent(json.agent);
    if (json.privateMemories) setMemories(json.privateMemories);
    if (json.messages) setMessages(json.messages);
    if (json.activity) setActivity(json.activity);
    if (json.browserSessions) setSessions(json.browserSessions);
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/avatar`, {
      method: "POST",
      body: form,
    });
    const json = (await res.json()) as { agent?: AgentRecord; error?: string };
    if (!res.ok) {
      toast({ title: "Avatar upload failed", message: json.error, kind: "error" });
      return;
    }
    if (json.agent) setAgent(json.agent);
    toast({ title: "Avatar updated", kind: "success" });
  }

  async function patchAgent(body: Record<string, unknown>, okTitle: string) {
    const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) {
      toast({ title: "Update failed", message: json.error, kind: "error" });
      return null;
    }
    toast({ title: okTitle, kind: "success" });
    if (json.accessToken) setRotated(json as ProvisionedAgentResult);
    await reloadProfile();
    return json;
  }

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/memory`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: memTitle, content: memContent }),
    });
    if (!res.ok) {
      toast({ title: "Failed to save note", kind: "error" });
      return;
    }
    setMemTitle("");
    setMemContent("");
    toast({ title: "Private working memory saved", kind: "success" });
    await reloadProfile();
  }

  async function handlePromoteMemory(memoryId: string) {
    const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/memory`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "promote", memoryId, kind: "lesson" }),
    });
    if (!res.ok) {
      toast({ title: "Promotion failed", kind: "error" });
      return;
    }
    toast({ title: "Proposed to shared intelligence", message: "Marked unverified with agent provenance.", kind: "success" });
    await reloadProfile();
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: msgKind, subject: msgSubject, body: msgBody }),
    });
    if (!res.ok) {
      toast({ title: "Message failed", kind: "error" });
      return;
    }
    setMsgSubject("");
    setMsgBody("");
    toast({ title: "Message delivered to agent queue", kind: "success" });
    await reloadProfile();
  }

  const tabs: Array<{ id: ProfileTab; label: string }> = [
    { id: "overview", label: "Overview" },
    { id: "tasks", label: `Tasks (${tasks.length})` },
    { id: "projects", label: `Projects (${assignedProjects.length})` },
    { id: "memory", label: `Memory (${memories.length})` },
    { id: "knowledge", label: `Knowledge (${knowledgeContributions.length})` },
    { id: "skills", label: "Skills & Actions" },
    { id: "communication", label: `Communication (${messages.length})` },
    { id: "activity", label: `Activity (${activity.length})` },
    { id: "permissions", label: "Permissions" },
    { id: "connection", label: "Connection" },
  ];

  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-muted)" }}>
        <Link href="/agents" style={{ color: "var(--text-secondary)", textDecoration: "none" }}>
          ← Agents Workforce
        </Link>
        <span>/</span>
        <span>{agent.name}</span>
      </div>

      {/* Hero header */}
      <section className="agt-profile-hero">
        <div style={{ display: "flex", alignItems: "center", gap: 16, minWidth: 0 }}>
          <div style={{ position: "relative" }}>
            <AgentAvatar name={agent.name} agentId={agent.id} platformId={agent.platformId} avatarUrl={agent.avatarUrl} size={64} />
            {isOwner ? (
              <>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={handleAvatarUpload} />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ display: "block", marginTop: 8, fontSize: 11, padding: "2px 6px" }}
                  onClick={() => fileRef.current?.click()}
                >
                  Change avatar
                </button>
              </>
            ) : null}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 650, color: "var(--text)" }}>{agent.name}</h1>
              <span className="agt-badge" data-tone={agent.connectionState === "connected" ? "ok" : agent.connectionState === "revoked" ? "danger" : "info"}>
                {agent.connectionState}
              </span>
              <span className="agt-badge" data-tone={agent.authState === "authorized" ? "ok" : "warn"}>
                {agent.authState}
              </span>
            </div>
            <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>
              {agent.role} · {agent.providerName} ({agent.platformLabel})
              {agent.modelName ? ` · Model: ${agent.modelName}` : " · Model: unknown"}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, fontSize: 12, color: "var(--text-muted)", flexWrap: "wrap" }}>
              <span>Agent ID: <code>{agent.id}</code></span>
              <CopyButton value={agent.id} label="Copy ID" />
              {agent.externalAgentId ? <span>· External ID: <code>{agent.externalAgentId}</code></span> : null}
            </div>
          </div>
        </div>

        {isOwner ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditOpen(true)}>
              Edit Profile
            </button>
            {agent.authState === "authorized" ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => patchAgent({ action: "suspend" }, "Agent suspended")}>
                Suspend
              </button>
            ) : agent.authState === "suspended" ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => patchAgent({ action: "resume" }, "Agent resumed")}>
                Resume
              </button>
            ) : null}
            {agent.authState !== "revoked" ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => patchAgent({ action: "rotate" }, "Credentials rotated")}>
                Rotate Token
              </button>
            ) : null}
            {agent.authState !== "revoked" ? (
              <button type="button" className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => patchAgent({ action: "revoke" }, "Agent revoked")}>
                Revoke
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Profile tabs */}
      <nav className="agt-profile-tabs" aria-label="Agent profile sections">
        {tabs.map((t) => (
          <button key={t.id} type="button" className="mkt-tab" data-active={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      {/* ── OVERVIEW ──────────────────────────────────────────────────────── */}
      {tab === "overview" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="agt-metrics">
            <div className="agt-metric-card">
              <span className="agt-metric-label">Registered</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{fmtTime(agent.createdAt)}</span>
            </div>
            <div className="agt-metric-card">
              <span className="agt-metric-label">Last observed activity</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{fmtTime(agent.lastActivityAt)}</span>
            </div>
            <div className="agt-metric-card">
              <span className="agt-metric-label">Current task</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{agent.currentTaskId ?? "Idle / unknown"}</span>
            </div>
            <div className="agt-metric-card">
              <span className="agt-metric-label">Access level</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>
                {agent.permissionProfile === "full_workspace" ? "Full Access" : agent.permissionProfile}
              </span>
            </div>
          </div>

          <section style={{ padding: 16, borderRadius: "var(--radius-lg)", border: "1px solid var(--border)", background: "var(--surface)" }}>
            <h2 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 600 }}>Responsibilities & Resource Locality</h2>
            <p style={{ margin: "0 0 12px", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>
              {agent.description || "No description recorded yet."}
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
              <span className="agt-badge" data-tone="ok">Cloud-resident: {locality.cloud} (always available)</span>
              <span className="agt-badge" data-tone="info">Synced records: {locality.synced}</span>
              <span className="agt-badge" data-tone={locality.localOnly > 0 ? "warn" : "neutral"}>
                Local-only files: {locality.localOnly} (Desktop required)
              </span>
            </div>
          </section>

          <section>
            <h2 style={{ margin: "0 0 10px", fontSize: 14, fontWeight: 600 }}>Verified Provider Capability Matrix</h2>
            <div className="agt-cap-grid">
              {CAPABILITY_LABELS.map((c) => {
                const supported = agent.capabilityProfile[c.key];
                return (
                  <div key={c.key} className="agt-cap-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong style={{ fontSize: 12.5 }}>{c.label}</strong>
                      <span className="agt-badge" data-tone={supported ? "ok" : "neutral"}>
                        {supported ? "Supported" : "Unsupported"}
                      </span>
                    </div>
                    <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{c.description}</span>
                  </div>
                );
              })}
            </div>
            <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
              <strong>Platform limitation:</strong> {platform.limitationNote}
            </p>
          </section>
        </div>
      ) : null}

      {/* ── TASKS ─────────────────────────────────────────────────────────── */}
      {tab === "tasks" ? (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {tasks.length === 0 ? (
            <div className="agt-metric-card" style={{ color: "var(--text-muted)", fontSize: 13 }}>
              No tasks currently assigned to or claimed by this agent.
            </div>
          ) : (
            tasks.map((t) => (
              <div key={t.id} className="agt-metric-card" style={{ gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong>{t.key} — {t.title}</strong>
                  <span className="agt-badge" data-tone={t.status === "verified" || t.status === "done" ? "ok" : t.status === "blocked" ? "danger" : "info"}>
                    {t.status}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Priority: {t.priority} · Evidence: {t.evidence.length} · Claimed: {t.claim ? `until ${fmtTime(t.claim.expiresAt)}` : "no"}
                  {t.blockerReason ? ` · Blocker: ${t.blockerReason}` : ""}
                </div>
              </div>
            ))
          )}
        </section>
      ) : null}

      {/* ── PROJECTS ──────────────────────────────────────────────────────── */}
      {tab === "projects" ? (
        <div className="agt-grid">
          {assignedProjects.length === 0 ? (
            <div className="agt-metric-card" style={{ color: "var(--text-muted)", fontSize: 13 }}>No projects assigned.</div>
          ) : (
            assignedProjects.map((p) => (
              <Link key={p.id} href={`/projects/${encodeURIComponent(p.id)}`} className="agt-card">
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{p.status} · {p.priority} priority</div>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>{p.objective || p.description || "Shared workspace project"}</p>
              </Link>
            ))
          )}
        </div>
      ) : null}

      {/* ── MEMORY (PRIVATE vs SHARED) ────────────────────────────────────── */}
      {tab === "memory" ? (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 18 }}>
          <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Private Agent Working Memory</h2>
            <form onSubmit={handleAddMemory} className="agt-metric-card" style={{ gap: 8 }}>
              <input value={memTitle} onChange={(e) => setMemTitle(e.target.value)} placeholder="Working note title" required />
              <textarea rows={2} value={memContent} onChange={(e) => setMemContent(e.target.value)} placeholder="Scratch findings (isolated from canonical facts until promoted)" required />
              <button type="submit" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-end" }}>Save Private Note</button>
            </form>
            {memories.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>No private working notes stored yet.</div>
            ) : (
              memories.map((m) => (
                <div key={m.id} className="agt-metric-card" style={{ gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong style={{ fontSize: 13.5 }}>{m.title}</strong>
                    {m.promotedIntelligenceId ? (
                      <span className="agt-badge" data-tone="ok">Proposed</span>
                    ) : (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => handlePromoteMemory(m.id)}>
                        Promote to Shared
                      </button>
                    )}
                  </div>
                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>{m.content}</p>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{fmtTime(m.updatedAt)}</div>
                </div>
              ))
            )}
          </section>

          <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Authorized Shared Workspace Intelligence</h2>
            {sharedIntelligence.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>No shared intelligence records yet.</div>
            ) : (
              sharedIntelligence.map((i) => (
                <div key={i.id} className="agt-metric-card" style={{ gap: 4 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{i.title}</strong>
                    <span className="agt-badge" data-tone={i.verification === "verified" ? "ok" : "warn"}>{i.verification}</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{i.kind} · {i.provenance}</div>
                </div>
              ))
            )}
          </section>
        </div>
      ) : null}

      {/* ── KNOWLEDGE CONTRIBUTIONS ───────────────────────────────────────── */}
      {tab === "knowledge" ? (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {knowledgeContributions.length === 0 ? (
            <div className="agt-metric-card" style={{ color: "var(--text-muted)", fontSize: 13 }}>
              No research proposals or shared knowledge contributions recorded from this agent yet.
            </div>
          ) : (
            knowledgeContributions.map((k) => (
              <div key={k.id} className="agt-metric-card" style={{ gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong>{k.title}</strong>
                  <span className="agt-badge" data-tone={k.verification === "verified" ? "ok" : k.verification === "disputed" ? "danger" : "warn"}>
                    {k.verification}
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>{k.content}</p>
                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Provenance: {k.provenance} · Updated {fmtTime(k.updatedAt)}</div>
              </div>
            ))
          )}
        </section>
      ) : null}

      {/* ── SKILLS & ACTIONS ──────────────────────────────────────────────── */}
      {tab === "skills" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <section>
            <h2 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 600 }}>Accessible Skills ({skills.length})</h2>
            <div className="agt-grid">
              {skills.length === 0 ? (
                <div style={{ fontSize: 13, color: "var(--text-muted)" }}>No skills synced yet.</div>
              ) : (
                skills.map((s) => (
                  <div key={s.id} className="agt-metric-card" style={{ gap: 4 }}>
                    <strong style={{ fontSize: 13 }}>{s.title}</strong>
                    <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{s.summary || s.content.slice(0, 100)}</span>
                  </div>
                ))
              )}
            </div>
          </section>
          <section>
            <h2 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 600 }}>Granted Scopes ({agent.scopes.length})</h2>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {agent.scopes.map((s) => (
                <span key={s} className="agt-badge" data-tone="info">{s}</span>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {/* ── COMMUNICATION & HANDOFFS ──────────────────────────────────────── */}
      {tab === "communication" ? (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1fr)", gap: 18 }}>
          <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Messages & Delegations</h2>
            <form onSubmit={handleSendMessage} className="agt-metric-card" style={{ gap: 8 }}>
              <div style={{ display: "grid", gridTemplateColumns: "160px 1fr", gap: 8 }}>
                <select value={msgKind} onChange={(e) => setMsgKind(e.target.value as AgentMessageKind)}>
                  <option value="message">Message</option>
                  <option value="delegation">Delegation</option>
                  <option value="review_request">Review Request</option>
                  <option value="collaboration">Collaboration</option>
                  <option value="handoff">Handoff</option>
                </select>
                <input value={msgSubject} onChange={(e) => setMsgSubject(e.target.value)} placeholder="Subject" />
              </div>
              <textarea rows={2} value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Message or queued task instruction for this agent..." required />
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: "flex-end" }}>Send to Agent Queue</button>
            </form>
            {messages.map((m) => (
              <div key={m.id} className="agt-metric-card" style={{ gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <strong>{m.fromName} · {m.subject || m.kind}</strong>
                  <span className="agt-badge" data-tone="neutral">{m.kind}</span>
                </div>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>{m.body}</p>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{fmtTime(m.createdAt)}</div>
              </div>
            ))}
          </section>

          <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Linked Handoffs ({handoffs.length})</h2>
            {handoffs.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>No handoffs recorded yet.</div>
            ) : (
              handoffs.map((h) => (
                <div key={h.id} className="agt-metric-card" style={{ gap: 4 }}>
                  <strong style={{ fontSize: 13 }}>{h.sourceAssistant} → {h.targetAssistant ?? "any"}</strong>
                  <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{h.currentState}</div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{fmtTime(h.createdAt)}</div>
                </div>
              ))
            )}
          </section>
        </div>
      ) : null}

      {/* ── ACTIVITY ──────────────────────────────────────────────────────── */}
      {tab === "activity" ? (
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {activity.length === 0 ? (
            <div className="agt-metric-card" style={{ color: "var(--text-muted)", fontSize: 13 }}>No recorded activity events yet.</div>
          ) : (
            activity.map((ev) => (
              <div key={ev.id} className="agt-metric-card" style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{ev.action}</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{ev.detail} · {fmtTime(ev.createdAt)}</div>
                </div>
                <span className="agt-badge" data-tone={ev.outcome === "ok" ? "ok" : ev.outcome === "error" || ev.outcome === "denied" ? "danger" : "neutral"}>
                  {ev.outcome}
                </span>
              </div>
            ))
          )}
        </section>
      ) : null}

      {/* ── PERMISSIONS ───────────────────────────────────────────────────── */}
      {tab === "permissions" ? (
        <section className="agt-metric-card" style={{ gap: 14 }}>
          <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
            Full Access grants all operational capabilities without repeated approval prompts. Owner account administration,
            credential custody, and protected production boundaries always remain strictly isolated.
          </div>

          <label className="field">
            <span>Permission Profile</span>
            <select value={permProfile} disabled={!isOwner} onChange={(e) => setPermProfile(e.target.value as PermissionProfile)}>
              <option value="collaborator">Collaborator</option>
              <option value="full_workspace">Full Access</option>
              <option value="readonly">Read-Only</option>
              <option value="custom">Custom Scopes</option>
            </select>
          </label>

          {permProfile === "custom" ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 6 }}>
              {ALL_WORKSPACE_SCOPES.map((s) => (
                <label key={s.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={permScopes.includes(s.id)}
                    onChange={(e) =>
                      setPermScopes((prev) =>
                        e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                      )
                    }
                  />
                  <span>{s.id}</span>
                </label>
              ))}
            </div>
          ) : null}

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <input type="checkbox" disabled={!isOwner} checked={allProj} onChange={(e) => setAllProj(e.target.checked)} />
              Access all authorized workspace projects
            </label>
            {!allProj ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {allProjects.map((p) => (
                  <label key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, padding: "4px 8px", border: "1px solid var(--border)", borderRadius: 6 }}>
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={projIds.includes(p.id)}
                      onChange={(e) =>
                        setProjIds((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)))
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            ) : null}
          </div>

          {isOwner ? (
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() =>
                  patchAgent(
                    {
                      permissionProfile: permProfile,
                      customScopes: permProfile === "custom" ? permScopes : undefined,
                      allowedProjectIds: allProj ? null : projIds,
                    },
                    "Permissions saved",
                  )
                }
              >
                Save Permissions
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* ── CONNECTION & SESSIONS ─────────────────────────────────────────── */}
      {tab === "connection" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="agt-metric-card" style={{ gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Cloud Gateway Endpoints</strong>
            <div style={{ fontSize: 12.5 }}>Remote MCP: <code>{baseUrl}/api/mcp</code> <CopyButton value={`${baseUrl}/api/mcp`} label="Copy" /></div>
            <div style={{ fontSize: 12.5 }}>REST Gateway: <code>{baseUrl}/api/gateway/execute</code> <CopyButton value={`${baseUrl}/api/gateway/execute`} label="Copy" /></div>
            <div style={{ fontSize: 12.5 }}>OpenAPI 3.1: <code>{baseUrl}/api/gateway/openapi.json</code></div>
            <div style={{ fontSize: 12.5 }}>Browser Session Exchange: <code>POST {baseUrl}/api/agents/browser-session</code></div>
            {initialConnection ? (
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                Token prefix: <code>{initialConnection.tokenPrefix ?? "none"}</code> · Requests: {initialConnection.requestCount} · Errors: {initialConnection.errorCount} · Expires: {fmtTime(initialConnection.tokenExpiresAt)}
              </div>
            ) : null}
          </section>

          <section className="agt-metric-card" style={{ gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Active Isolated Browser Sessions ({sessions.filter((s) => !s.revokedAt).length})</strong>
            {sessions.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>No browser sessions established yet.</div>
            ) : (
              sessions.map((s) => (
                <div key={s.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, borderTop: "1px solid var(--border-faint)", paddingTop: 8 }}>
                  <div>
                    <code>{s.id}</code> · Expires {fmtTime(s.expiresAt)} {s.revokedAt ? "(revoked)" : "(active)"}
                  </div>
                  {isOwner && !s.revokedAt ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => patchAgent({ action: "revoke_session", sessionId: s.id }, "Browser session revoked")}>
                      Revoke Session
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </section>

          <section className="agt-metric-card" style={{ gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Execution Instances ({executions.length})</strong>
            {executions.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>No execution heartbeats recorded yet.</div>
            ) : (
              executions.map((ex) => (
                <div key={ex.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, borderTop: "1px solid var(--border-faint)", paddingTop: 8 }}>
                  <div><code>{ex.id}</code> · {ex.summary || "Heartbeat"} · {fmtTime(ex.lastHeartbeatAt)}</div>
                  <span className="agt-badge" data-tone={ex.status === "completed" ? "ok" : ex.status === "failed" ? "danger" : "info"}>{ex.status}</span>
                </div>
              ))
            )}
          </section>
        </div>
      ) : null}

      {/* Edit Profile Modal */}
      <Dialog open={editOpen} onClose={() => setEditOpen(false)} title="Edit Agent Profile">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await patchAgent(
              { name: editName, role: editRole, description: editDesc, modelName: editModel || null, externalAgentId: editExternal || null },
              "Agent profile updated",
            );
            setEditOpen(false);
          }}
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          <label className="field"><span>Name</span><input value={editName} onChange={(e) => setEditName(e.target.value)} required /></label>
          <label className="field"><span>Role</span><input value={editRole} onChange={(e) => setEditRole(e.target.value)} required /></label>
          <label className="field"><span>Description</span><textarea rows={2} value={editDesc} onChange={(e) => setEditDesc(e.target.value)} /></label>
          <label className="field"><span>Model name</span><input value={editModel} onChange={(e) => setEditModel(e.target.value)} /></label>
          <label className="field"><span>External Agent ID</span><input value={editExternal} onChange={(e) => setEditExternal(e.target.value)} /></label>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary btn-sm">Save Changes</button>
          </div>
        </form>
      </Dialog>

      {/* Rotated Token Modal */}
      <Dialog open={Boolean(rotated)} onClose={() => setRotated(null)} title="Rotated Agent Credentials">
        {rotated ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
            <div>Prior tokens and browser sessions have been revoked.</div>
            <div><strong>New Access Token:</strong> <code>{rotated.accessToken}</code> <CopyButton value={rotated.accessToken} label="Copy" /></div>
            <div><strong>New Refresh Token:</strong> <code>{rotated.refreshToken}</code> <CopyButton value={rotated.refreshToken} label="Copy" /></div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
