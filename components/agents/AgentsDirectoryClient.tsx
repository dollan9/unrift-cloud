"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import { CopyButton } from "@/components/ui/CopyButton";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { AGENT_PLATFORMS, buildAgentConnectionSnippet, getAgentPlatform } from "@/lib/agents/providers";
import type {
  AgentAccessRequest,
  AgentPlatformId,
  AgentRecord,
  ProvisionedAgentResult,
} from "@/lib/agents/types";
import type { PermissionProfile } from "@/lib/workspace/types";

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "No activity yet";
  return iso.slice(0, 16).replace("T", " ") + " UTC";
}

function connTone(state: AgentRecord["connectionState"]): "ok" | "info" | "warn" | "danger" | "neutral" {
  if (state === "connected") return "ok";
  if (state === "idle" || state === "registered") return "info";
  if (state === "suspended" || state === "disconnected") return "warn";
  if (state === "revoked") return "danger";
  return "neutral";
}

function authTone(state: AgentRecord["authState"]): "ok" | "info" | "warn" | "danger" | "neutral" {
  if (state === "authorized") return "ok";
  if (state === "pending") return "info";
  if (state === "suspended" || state === "expired") return "warn";
  if (state === "revoked") return "danger";
  return "neutral";
}

export function AgentsDirectoryClient({
  initialAgents,
  initialRequests,
  projects,
  taskCountByAssistant,
  baseUrl,
  isOwner,
}: {
  initialAgents: AgentRecord[];
  initialRequests: AgentAccessRequest[];
  projects: Array<{ id: string; name: string }>;
  taskCountByAssistant: Record<string, number>;
  baseUrl: string;
  isOwner: boolean;
}) {
  const toast = useToast();
  const [agents, setAgents] = useState<AgentRecord[]>(initialAgents);
  const [requests, setRequests] = useState<AgentAccessRequest[]>(initialRequests);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // Filters
  const [query, setQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [authFilter, setAuthFilter] = useState("all");
  const [sort, setSort] = useState<"activity" | "name" | "created">("activity");

  // Registration dialog
  const [registerOpen, setRegisterOpen] = useState(false);
  const [platformId, setPlatformId] = useState<AgentPlatformId>("claude-agent");
  const [name, setName] = useState("");
  const [role, setRole] = useState("Autonomous Researcher");
  const [description, setDescription] = useState("");
  const [externalId, setExternalId] = useState("");
  const [modelName, setModelName] = useState("");
  const [permissionProfile, setPermissionProfile] = useState<PermissionProfile>("collaborator");
  const [allProjectsFlag, setAllProjectsFlag] = useState(true);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // One-time credential result dialog
  const [provisioned, setProvisioned] = useState<ProvisionedAgentResult | null>(null);

  const selectedPlatform = getAgentPlatform(platformId);

  const uniqueRoles = useMemo(
    () => Array.from(new Set(agents.map((a) => a.role))).sort((a, b) => a.localeCompare(b)),
    [agents],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return agents
      .filter((a) => {
        if (providerFilter !== "all" && a.providerId !== providerFilter) return false;
        if (roleFilter !== "all" && a.role !== roleFilter) return false;
        if (statusFilter !== "all" && a.connectionState !== statusFilter) return false;
        if (authFilter !== "all" && a.authState !== authFilter) return false;
        if (q) {
          const hay = `${a.id} ${a.name} ${a.providerName} ${a.platformLabel} ${a.role} ${a.description}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => {
        if (sort === "name") return a.name.localeCompare(b.name);
        if (sort === "created") return b.createdAt.localeCompare(a.createdAt);
        return (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "") || a.name.localeCompare(b.name);
      });
  }, [agents, query, providerFilter, roleFilter, statusFilter, authFilter, sort]);

  async function refreshList() {
    const res = await fetch("/api/agents", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as {
      agents: AgentRecord[];
      pendingRequests: AgentAccessRequest[];
    };
    setAgents(json.agents);
    setRequests(json.pendingRequests);
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          platformId,
          role: role.trim() || "Autonomous Agent",
          description: description.trim(),
          externalAgentId: externalId.trim() || null,
          modelName: modelName.trim() || null,
          permissionProfile,
          allowedProjectIds: allProjectsFlag ? null : selectedProjects,
        }),
      });
      const json = (await res.json()) as ProvisionedAgentResult & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to register agent");
      setRegisterOpen(false);
      setProvisioned(json);
      setName("");
      setDescription("");
      setExternalId("");
      setModelName("");
      await refreshList();
      toast({ title: `${json.agent.name} registered`, message: "Copy the one-time credentials now.", kind: "success" });
    } catch (err) {
      toast({
        title: "Registration failed",
        message: err instanceof Error ? err.message : "Error",
        kind: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestDecision(requestId: string, action: "approve" | "reject") {
    try {
      const res = await fetch("/api/agents/requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, action }),
      });
      const json = (await res.json()) as Partial<ProvisionedAgentResult> & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to process request");
      if (action === "approve" && json.accessToken && json.agent) {
        setProvisioned(json as ProvisionedAgentResult);
      }
      toast({
        title: action === "approve" ? "Agent request approved" : "Agent request rejected",
        kind: action === "approve" ? "success" : "info",
      });
      await refreshList();
    } catch (err) {
      toast({
        title: "Action failed",
        message: err instanceof Error ? err.message : "Error",
        kind: "error",
      });
    }
  }

  async function handleQuickAction(agentId: string, action: "suspend" | "resume" | "revoke") {
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed");
      toast({ title: `Agent ${action === "suspend" ? "suspended" : action === "resume" ? "resumed" : "revoked"}`, kind: "success" });
      await refreshList();
    } catch (err) {
      toast({ title: "Action failed", message: err instanceof Error ? err.message : "Error", kind: "error" });
    }
  }

  const activeCount = agents.filter((a) => a.authState === "authorized").length;
  const connectedCount = agents.filter((a) => a.connectionState === "connected" || a.connectionState === "idle").length;
  const totalAssignedTasks = agents.reduce(
    (s, a) => s + (taskCountByAssistant[a.assistantId ?? ""] ?? 0) + (taskCountByAssistant[a.id] ?? 0),
    0,
  );

  const snippet = provisioned
    ? buildAgentConnectionSnippet({
        baseUrl,
        platformId: provisioned.agent.platformId,
        agentId: provisioned.agent.id,
        accessToken: provisioned.accessToken,
        refreshToken: provisioned.refreshToken,
      })
    : null;

  return (
    <>
      <PageHeader
        title="Agents"
        subtitle="Manage your autonomous AI workforce with persistent identities, scoped cloud access, and shared intelligence."
      >
        {isOwner ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setRegisterOpen(true)}>
            <Icon name="plus" size={13} />
            Register Agent
          </button>
        ) : null}
      </PageHeader>

      <div className="page-body" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        {/* Workforce KPI strip */}
        <div className="agt-metrics">
          <div className="agt-metric-card">
            <span className="agt-metric-label">Registered agents</span>
            <span className="agt-metric-value">{agents.length.toLocaleString("en-US")}</span>
          </div>
          <div className="agt-metric-card">
            <span className="agt-metric-label">Authorized</span>
            <span className="agt-metric-value">{activeCount.toLocaleString("en-US")}</span>
          </div>
          <div className="agt-metric-card">
            <span className="agt-metric-label">Active / idle</span>
            <span className="agt-metric-value">{connectedCount.toLocaleString("en-US")}</span>
          </div>
          <div className="agt-metric-card">
            <span className="agt-metric-label">Pending requests</span>
            <span className="agt-metric-value">{requests.length.toLocaleString("en-US")}</span>
          </div>
        </div>

        {/* Pending external agent authorization requests */}
        {isOwner && requests.length > 0 ? (
          <section
            style={{
              padding: 16,
              borderRadius: "var(--radius-lg)",
              border: "1px solid var(--accent-line)",
              background: "var(--accent-soft)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <strong style={{ fontSize: 13.5, color: "var(--text)" }}>
              Pending Agent Authorization Requests ({requests.length})
            </strong>
            {requests.map((req) => (
              <div
                key={req.id}
                style={{
                  padding: "10px 12px",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                    {req.requestedName} · <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>{getAgentPlatform(req.platformId).label}</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Role: {req.role} · Requested: {req.requestedProfile} · Expires {req.expiresAt.slice(0, 10)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleRequestDecision(req.id, "approve")}
                  >
                    Approve & Mint Credentials
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleRequestDecision(req.id, "reject")}
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {/* Toolbar */}
        <div className="agt-toolbar">
          <div className="mkt-search-wrap" style={{ flex: "1 1 240px" }}>
            <span className="mkt-search-icon">
              <Icon name="search" size={14} />
            </span>
            <input
              type="search"
              className="mkt-search-input"
              style={{ height: 34, fontSize: 13 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search agents by name, ID, provider, or role..."
            />
          </div>

          <select value={providerFilter} onChange={(e) => setProviderFilter(e.target.value)} aria-label="Filter by provider">
            <option value="all">All providers</option>
            <option value="openai">OpenAI (Dots)</option>
            <option value="muse">Muse</option>
            <option value="google">Google (Gemini)</option>
            <option value="xai">xAI (Grok)</option>
            <option value="anthropic">Anthropic (Claude)</option>
            <option value="custom">Custom</option>
          </select>

          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label="Filter by role">
            <option value="all">All roles</option>
            {uniqueRoles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by connection status">
            <option value="all">All statuses</option>
            <option value="connected">Connected</option>
            <option value="idle">Idle</option>
            <option value="registered">Registered</option>
            <option value="suspended">Suspended</option>
            <option value="revoked">Revoked</option>
          </select>

          <select value={authFilter} onChange={(e) => setAuthFilter(e.target.value)} aria-label="Filter by authorization">
            <option value="all">All auth</option>
            <option value="authorized">Authorized</option>
            <option value="suspended">Suspended</option>
            <option value="revoked">Revoked</option>
          </select>

          <select value={sort} onChange={(e) => setSort(e.target.value as "activity" | "name" | "created")} aria-label="Sort agents">
            <option value="activity">Recent activity</option>
            <option value="name">Name (A–Z)</option>
            <option value="created">Newest</option>
          </select>

          <div className="mkt-tabs" role="group" aria-label="View mode">
            <button type="button" className="mkt-tab" style={{ padding: "4px 8px" }} data-active={viewMode === "grid"} onClick={() => setViewMode("grid")} aria-label="Grid view">
              <Icon name="board" size={13} />
            </button>
            <button type="button" className="mkt-tab" style={{ padding: "4px 8px" }} data-active={viewMode === "list"} onClick={() => setViewMode("list")} aria-label="List view">
              <Icon name="list" size={13} />
            </button>
          </div>
        </div>

        {/* Empty State */}
        {filtered.length === 0 ? (
          <div
            style={{
              padding: "48px 24px",
              textAlign: "center",
              borderRadius: "var(--radius-lg)",
              border: "1px dashed var(--border-strong)",
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
            }}
          >
            <Icon name="cpu" size={24} />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
              {agents.length === 0 ? "No autonomous agents registered yet" : "No agents match your filters"}
            </h2>
            <p style={{ margin: 0, maxWidth: 480, fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {agents.length === 0
                ? "Register individual ChatGPT Dots, Muse, Gemini, Grok, Claude, or custom autonomous agents as distinct digital employees with scoped Cloud access."
                : "Adjust your search or filter selections to view matching workforce agents."}
            </p>
            {isOwner && agents.length === 0 ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setRegisterOpen(true)}>
                <Icon name="plus" size={13} />
                Register your first agent
              </button>
            ) : null}
          </div>
        ) : viewMode === "grid" ? (
          <div className="agt-grid">
            {filtered.map((a) => {
              const taskCount = (taskCountByAssistant[a.assistantId ?? ""] ?? 0) + (taskCountByAssistant[a.id] ?? 0);
              const projectCount = a.allowedProjectIds === null ? projects.length : a.allowedProjectIds.length;
              const capCount = Object.values(a.capabilityProfile).filter(Boolean).length;
              return (
                <Link key={a.id} href={`/agents/${encodeURIComponent(a.id)}`} className="agt-card">
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      <AgentAvatar name={a.name} agentId={a.id} platformId={a.platformId} avatarUrl={a.avatarUrl} size={44} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14.5, fontWeight: 650, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {a.name}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          {a.role} · {a.platformLabel}
                        </div>
                      </div>
                    </div>
                    <span className="agt-badge" data-tone={connTone(a.connectionState)}>
                      {a.connectionState}
                    </span>
                  </div>

                  <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45, color: "var(--text-secondary)", minHeight: 36 }}>
                    {a.description || `${a.providerName} autonomous worker (${a.id}).`}
                  </p>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <span className="agt-badge" data-tone={authTone(a.authState)}>
                      {a.authState}
                    </span>
                    <span className="agt-badge" data-tone="neutral">
                      {a.permissionProfile === "full_workspace" ? "Full Access" : a.permissionProfile}
                    </span>
                    <span className="agt-badge" data-tone="neutral">
                      {capCount}/11 caps
                    </span>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 8,
                      paddingTop: 10,
                      borderTop: "1px solid var(--border-faint)",
                      fontSize: 11.5,
                      color: "var(--text-muted)",
                    }}
                  >
                    <div>
                      <div>Last activity</div>
                      <div style={{ color: "var(--text-secondary)", marginTop: 1 }}>{fmtDate(a.lastActivityAt)}</div>
                    </div>
                    <div>
                      <div>Scope & queue</div>
                      <div style={{ color: "var(--text-secondary)", marginTop: 1 }}>
                        {projectCount} proj · {taskCount} tasks{a.currentTaskId ? " · busy" : ""}
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <div className="agt-table-wrap">
            <table className="agt-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Provider / Platform</th>
                  <th>Role</th>
                  <th>Connection</th>
                  <th>Auth</th>
                  <th>Last Activity</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/agents/${encodeURIComponent(a.id)}`} style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
                        <AgentAvatar name={a.name} agentId={a.id} platformId={a.platformId} avatarUrl={a.avatarUrl} size={34} />
                        <div>
                          <div style={{ fontWeight: 600 }}>{a.name}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>{a.id}</div>
                        </div>
                      </Link>
                    </td>
                    <td>{a.providerName} · {a.platformLabel}</td>
                    <td>{a.role}</td>
                    <td><span className="agt-badge" data-tone={connTone(a.connectionState)}>{a.connectionState}</span></td>
                    <td><span className="agt-badge" data-tone={authTone(a.authState)}>{a.authState}</span></td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{fmtDate(a.lastActivityAt)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <Link href={`/agents/${encodeURIComponent(a.id)}`} className="btn btn-secondary btn-sm">Profile</Link>
                        {isOwner && a.authState === "authorized" ? (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleQuickAction(a.id, "suspend")}>Suspend</button>
                        ) : isOwner && a.authState === "suspended" ? (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleQuickAction(a.id, "resume")}>Resume</button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Quick note confirming honest queue visibility */}
        {agents.length > 0 && totalAssignedTasks === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
            Execution state is strictly derived from real heartbeats and task claims. No simulated activity is shown.
          </div>
        ) : null}
      </div>

      {/* Register Agent Modal */}
      <Dialog
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        title="Register Autonomous Agent"
        description="Each agent receives its own persistent Agent ID, delegated credential grant, and isolated permissions. Multiple agents from the same provider stay distinct."
        width={640}
      >
        <form onSubmit={handleRegister} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <label className="field">
            <span>Platform</span>
            <select value={platformId} onChange={(e) => setPlatformId(e.target.value as AgentPlatformId)}>
              {AGENT_PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.providerName} — {p.label} ({p.supportLevel})
                </option>
              ))}
            </select>
          </label>

          <div
            style={{
              padding: "10px 12px",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--border)",
              background: "var(--bg-subtle)",
              fontSize: 12,
              lineHeight: 1.45,
              color: "var(--text-secondary)",
            }}
          >
            <div><strong>Integration:</strong> {selectedPlatform.protocolNote}</div>
            <div style={{ marginTop: 4, color: "var(--text-muted)" }}><strong>Known limitation:</strong> {selectedPlatform.limitationNote}</div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <label className="field">
              <span>Agent name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Market Research Dot" required />
            </label>
            <label className="field">
              <span>Role</span>
              <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Market Researcher" required />
            </label>
          </div>

          <label className="field">
            <span>Description & responsibilities</span>
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this digital employee owns inside your workspace..." />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <label className="field">
              <span>External agent ID (optional)</span>
              <input value={externalId} onChange={(e) => setExternalId(e.target.value)} placeholder="Provider-assigned ID" />
            </label>
            <label className="field">
              <span>Model name (optional)</span>
              <input value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder="Leave blank if unknown" />
            </label>
          </div>

          <label className="field">
            <span>Permission profile</span>
            <select value={permissionProfile} onChange={(e) => setPermissionProfile(e.target.value as PermissionProfile)}>
              <option value="collaborator">Collaborator (tasks, memory, docs, messaging, delegation)</option>
              <option value="full_workspace">Full Access (all operational capabilities; never owner admin)</option>
              <option value="readonly">Read-Only (inspect authorized context only)</option>
            </select>
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <input type="checkbox" checked={allProjectsFlag} onChange={(e) => setAllProjectsFlag(e.target.checked)} />
              Access all authorized workspace projects
            </label>
            {!allProjectsFlag ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
                {projects.map((p) => (
                  <label key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, padding: "4px 8px", border: "1px solid var(--border)", borderRadius: 6 }}>
                    <input
                      type="checkbox"
                      checked={selectedProjects.includes(p.id)}
                      onChange={(e) =>
                        setSelectedProjects((prev) =>
                          e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                        )
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            ) : null}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRegisterOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting ? "Provisioning..." : "Create & Issue Credentials"}
            </button>
          </div>
        </form>
      </Dialog>

      {/* One-time Provisioned Credentials Modal */}
      <Dialog
        open={Boolean(provisioned)}
        onClose={() => setProvisioned(null)}
        title={`Credentials Issued — ${provisioned?.agent.name ?? ""}`}
        description="Save these credentials now. Only SHA-256 hashes are stored in PostgreSQL; you can rotate or revoke access anytime from the agent profile."
        width={680}
      >
        {provisioned && snippet ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ fontSize: 12 }}>
                <strong>Permanent Agent ID:</strong> <code>{provisioned.agent.id}</code> <CopyButton value={provisioned.agent.id} label="Copy" />
              </div>
              <div style={{ fontSize: 12 }}>
                <strong>Access Token:</strong> <code>{provisioned.accessToken}</code> <CopyButton value={provisioned.accessToken} label="Copy" />
              </div>
              <div style={{ fontSize: 12 }}>
                <strong>Refresh Token:</strong> <code>{provisioned.refreshToken}</code> <CopyButton value={provisioned.refreshToken} label="Copy" />
              </div>
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <strong style={{ fontSize: 12.5 }}>Remote MCP Config</strong>
                <CopyButton value={snippet.mcpSnippet} label="Copy JSON" />
              </div>
              <pre style={{ margin: 0, padding: 10, borderRadius: 6, background: "var(--bg-subtle)", border: "1px solid var(--border)", fontSize: 11.5, overflowX: "auto" }}>
                {snippet.mcpSnippet}
              </pre>
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <strong style={{ fontSize: 12.5 }}>REST Gateway & Token Refresh</strong>
                <CopyButton value={snippet.apiSnippet} label="Copy" />
              </div>
              <pre style={{ margin: 0, padding: 10, borderRadius: 6, background: "var(--bg-subtle)", border: "1px solid var(--border)", fontSize: 11.5, overflowX: "auto" }}>
                {snippet.apiSnippet}
              </pre>
            </div>

            {provisioned.agent.capabilityProfile.browserAccess ? (
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <strong style={{ fontSize: 12.5 }}>Isolated Agent Browser Session Exchange</strong>
                  <CopyButton value={snippet.browserSnippet} label="Copy" />
                </div>
                <pre style={{ margin: 0, padding: 10, borderRadius: 6, background: "var(--bg-subtle)", border: "1px solid var(--border)", fontSize: 11.5, overflowX: "auto" }}>
                  {snippet.browserSnippet}
                </pre>
              </div>
            ) : null}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Link href={`/agents/${encodeURIComponent(provisioned.agent.id)}`} className="btn btn-primary btn-sm" onClick={() => setProvisioned(null)}>
                Open Agent Profile
              </Link>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
