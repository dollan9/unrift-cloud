"use client";

import { useState } from "react";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";
import { PluginInstallCard } from "@/components/workspace/PluginInstallCard";
import { isPluginHost } from "@/lib/connections/plugin-catalog";
import { useToast } from "@/components/ui/Toast";
import { HOST_TEMPLATES, getHostTemplate } from "@/lib/connections/hosts";
import { ALL_WORKSPACE_SCOPES } from "@/lib/connections/permissions";
import type { SafeConnection } from "@/lib/connections/store";
import type {
  ConnectionCategory,
  ConnectionMethod,
  PermissionProfile,
  Project,
} from "@/lib/workspace/types";

interface TestStep {
  check: string;
  ok: boolean;
  latencyMs: number;
  detail: string;
}

function statusPill(status: string) {
  if (status === "connected" || status === "available" || status === "running") return "pill pill-success";
  if (status === "authorized" || status === "waiting" || status === "assigned") return "pill pill-warning";
  if (status === "revoked" || status === "disconnected" || status === "blocked") return "pill pill-danger";
  return "pill";
}

export function ConnectionsClient({
  initialConnections,
  projects,
  baseUrl,
}: {
  initialConnections: SafeConnection[];
  projects: Project[];
  baseUrl: string;
}) {
  const notify = useToast();
  const [connections, setConnections] = useState(initialConnections);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [category, setCategory] = useState<ConnectionCategory>("desktop");
  const [hostId, setHostId] = useState("claude-code");
  const [method, setMethod] = useState<ConnectionMethod>("remote-mcp");
  const [name, setName] = useState("");
  const [profile, setProfile] = useState<PermissionProfile>("full_workspace");
  const [projectScope, setProjectScope] = useState<"all" | "selected">("all");
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [customScopes, setCustomScopes] = useState<string[]>(["project:read", "task:read", "knowledge:read"]);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [createdConn, setCreatedConn] = useState<SafeConnection | null>(null);
  const [rotatedSecret, setRotatedSecret] = useState<{ name: string; token: string } | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; ok: boolean; steps: TestStep[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const hostsForCategory = HOST_TEMPLATES.filter((h) => h.category === category);
  const activeHost = getHostTemplate(hostId) ?? HOST_TEMPLATES[0]!;

  async function refresh() {
    const res = await fetch("/api/workspace/connections");
    if (res.ok) {
      const data = (await res.json()) as { connections: SafeConnection[] };
      setConnections(data.connections);
    }
  }

  function resetWizard() {
    setStep(1);
    setName("");
    setProfile("full_workspace");
    setProjectScope("all");
    setSelectedProjects([]);
    setIssuedToken(null);
    setCreatedConn(null);
    setTestResult(null);
  }

  async function createConnection() {
    const finalName = name.trim() || `${activeHost.label} Connection`;
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: finalName,
          category,
          hostId: activeHost.id,
          method,
          profile,
          customScopes: profile === "custom" ? customScopes : undefined,
          allowedProjectIds: projectScope === "all" ? null : selectedProjects,
        }),
      });
      const data = (await res.json()) as {
        connection?: SafeConnection;
        accessToken?: string;
        error?: string;
      };
      if (!res.ok || !data.connection || !data.accessToken) {
        notify({ kind: "error", title: "Could not create connection", message: data.error });
        return;
      }
      setCreatedConn(data.connection);
      setIssuedToken(data.accessToken);
      setStep(4);
      await refresh();
      notify({ kind: "success", title: "Connection authorized", message: "Copy your one-time token now." });
    } finally {
      setBusy(false);
    }
  }

  async function runTest(id: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/workspace/connections/${id}/test`, { method: "POST" });
      const data = (await res.json()) as { ok: boolean; steps: TestStep[] };
      setTestResult({ id, ok: data.ok, steps: data.steps ?? [] });
      if (createdConn?.id === id) setStep(5);
      notify({
        kind: data.ok ? "success" : "error",
        title: data.ok ? "All connection checks passed" : "Connection check reported issues",
      });
    } finally {
      setBusy(false);
    }
  }

  async function action(id: string, op: "rotate" | "revoke" | "disable" | "enable" | "remove") {
    if (op === "remove") {
      await fetch(`/api/workspace/connections/${id}`, { method: "DELETE" });
      await refresh();
      notify({ kind: "info", title: "Connection removed" });
      return;
    }
    const body =
      op === "rotate"
        ? { action: "rotate" }
        : op === "revoke"
          ? { action: "revoke" }
          : { enabled: op === "enable" };
    const res = await fetch(`/api/workspace/connections/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const data = (await res.json()) as { connection?: SafeConnection; accessToken?: string };
      if (op === "rotate" && data.accessToken && data.connection) {
        setRotatedSecret({ name: data.connection.name, token: data.accessToken });
      }
      await refresh();
      notify({ kind: "success", title: `Connection ${op}d` });
    }
  }

  function downloadConfig(filename: string, content: string) {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const generated = issuedToken
    ? activeHost.buildConfig({ baseUrl, token: issuedToken, connectionName: createdConn?.name ?? activeHost.label })
    : null;

  return (
    <div className="ws-grid">
      <PluginInstallCard baseUrl={baseUrl} />
      <div className="ws-grid-4">
        <div className="ws-kpi">
          <span className="ws-kpi-label">Active connections</span>
          <span className="ws-kpi-value">{connections.filter((c) => c.enabled && c.status !== "revoked").length}</span>
        </div>
        <div className="ws-kpi">
          <span className="ws-kpi-label">Verified connected</span>
          <span className="ws-kpi-value">{connections.filter((c) => c.status === "connected").length}</span>
        </div>
        <details className="ws-kpi">
          <summary className="ws-kpi-label">Connection endpoints</summary>
          <span className="ws-kpi-label">
            <span>Remote MCP endpoint</span>
            <CopyButton value={`${baseUrl}/api/mcp`} label="Remote MCP endpoint" />
          </span>
          <span
            className="mono"
            title={`${baseUrl}/api/mcp`}
            style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {baseUrl}/api/mcp
          </span>
          <span className="ws-kpi-label">
            <span>OpenAPI 3.1 schema</span>
            <CopyButton value={`${baseUrl}/api/gateway/openapi.json`} label="OpenAPI schema URL" />
          </span>
          <span
            className="mono"
            title={`${baseUrl}/api/gateway/openapi.json`}
            style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {baseUrl}/api/gateway/openapi.json
          </span>
        </details>
      </div>

      {rotatedSecret ? (
        <div className="ws-banner" role="alert">
          <div style={{ minWidth: 0, flex: 1 }}>
            <strong>New token for {rotatedSecret.name} (shown once):</strong>{" "}
            <code className="mono">{rotatedSecret.token}</code>
            <div style={{ fontSize: 11.5, marginTop: 4 }}>Previous access and refresh tokens were invalidated immediately.</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <CopyButton value={rotatedSecret.token} label="new connection token" />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRotatedSecret(null)}>Dismiss</button>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ margin: 0, fontSize: 15 }}>Authorized Connections ({connections.length})</h2>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            resetWizard();
            setWizardOpen((v) => !v);
          }}
        >
          <Icon name="plus" size={13} />
          {wizardOpen ? "Close wizard" : "Manual connection"}
        </button>
      </div>

      {wizardOpen ? (
        <section className="ws-card">
          <div className="ws-card-head">
            <h3 className="ws-card-title">New AI Connection — Step {step} of 5</h3>
            <div className="ws-tabs">
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <span key={n} className="ws-tab" data-active={step === n}>{n}</span>
              ))}
            </div>
          </div>

          {step === 1 ? (
            <div className="ws-grid-4">
              {([
                ["desktop", "Desktop AI", "Codex, Claude Code, Gemini CLI, Cursor, Windsurf, Cline, Qoder"],
                ["web", "Web AI", "Claude Web OAuth Connector, ChatGPT Actions, Gemini notes"],
                ["agent", "Autonomous Agent", "Rust, Python, TypeScript workers & automations"],
                ["custom", "Custom Integration", "Any vendor-neutral REST or Remote MCP client"],
              ] as const).map(([id, title, desc]) => (
                <button
                  key={id}
                  type="button"
                  className="ws-card"
                  style={{
                    textAlign: "left",
                    cursor: "pointer",
                    borderColor: category === id ? "var(--accent)" : "var(--border)",
                  }}
                  onClick={() => {
                    setCategory(id);
                    const first = HOST_TEMPLATES.find((h) => h.category === id);
                    if (first) {
                      setHostId(first.id);
                      setMethod(first.supportedMethods[0]!);
                    }
                    setStep(2);
                  }}
                >
                  <strong style={{ display: "block", marginBottom: 4 }}>{title}</strong>
                  <span style={{ fontSize: 12, color: "var(--text-faint)" }}>{desc}</span>
                </button>
              ))}
            </div>
          ) : null}

          {step === 2 ? (
            <div className="ws-grid">
              <div className="ws-grid-3">
                {hostsForCategory.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className="ws-card"
                    style={{
                      textAlign: "left",
                      cursor: "pointer",
                      borderColor: hostId === h.id ? "var(--accent)" : "var(--border)",
                    }}
                    onClick={() => {
                      setHostId(h.id);
                      setMethod(h.supportedMethods[0]!);
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <strong>{h.label}</strong>
                      <span className={h.supportLevel === "verified_spec" ? "pill pill-success" : h.supportLevel === "partial" ? "pill pill-warning" : "pill pill-danger"}>
                        {h.supportLevel === "verified_spec" ? "supported" : h.supportLevel}
                      </span>
                    </div>
                    <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{h.note}</span>
                  </button>
                ))}
              </div>
              {isPluginHost(activeHost.id) ? <PluginInstallCard key={activeHost.id} baseUrl={baseUrl} initialHost={activeHost.id} compact /> : null}
              <div className="ws-toolbar">
                <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>Method:</span>
                {activeHost.supportedMethods.map((m) => (
                  <button key={m} type="button" className="ws-tab" data-active={method === m} onClick={() => setMethod(m)}>
                    {m}
                  </button>
                ))}
                <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStep(1)}>Back</button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setStep(3)}>Next: Permissions</button>
                </div>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="ws-grid">
              <div className="ws-grid-2">
                <div className="field">
                  <label className="field-label">Connection name</label>
                  <input className="input" placeholder={`${activeHost.label} (Work)`} value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="field">
                  <label className="field-label">Access profile</label>
                  <select className="input" value={profile} onChange={(e) => setProfile(e.target.value as PermissionProfile)}>
                    <option value="full_workspace">Full Workspace Access (all ordinary ops)</option>
                    <option value="collaborator">Project collaborator</option>
                    <option value="readonly">Read-only</option>
                    <option value="custom">Custom permissions</option>
                  </select>
                </div>
              </div>
              <div className="ws-toolbar">
                <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>Projects:</span>
                <button type="button" className="ws-tab" data-active={projectScope === "all"} onClick={() => setProjectScope("all")}>All authorized projects</button>
                <button type="button" className="ws-tab" data-active={projectScope === "selected"} onClick={() => setProjectScope("selected")}>Selected projects</button>
              </div>
              {projectScope === "selected" ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {projects.length === 0 ? (
                    <span className="hint">No projects created yet.</span>
                  ) : (
                    projects.map((p) => (
                      <label key={p.id} className="pill" style={{ cursor: "pointer" }}>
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
                    ))
                  )}
                </div>
              ) : null}
              {profile === "custom" ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ALL_WORKSPACE_SCOPES.map((sc) => (
                    <label key={sc.id} className="pill" style={{ cursor: "pointer" }} title={sc.label}>
                      <input
                        type="checkbox"
                        checked={customScopes.includes(sc.id)}
                        onChange={(e) =>
                          setCustomScopes((prev) =>
                            e.target.checked ? [...prev, sc.id] : prev.filter((s) => s !== sc.id),
                          )
                        }
                      />
                      <span className="mono" style={{ fontSize: 10.5 }}>{sc.id}</span>
                    </label>
                  ))}
                </div>
              ) : null}
              <p className="hint" style={{ margin: 0, fontSize: 11.5 }}>
                Protected owner capabilities (account ownership, credential admin, hard rule activation, raw secrets) are always excluded from AI connections.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStep(2)}>Back</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void createConnection()} disabled={busy}>
                  {busy ? "Authorizing…" : "Authorize & generate config"}
                </button>
              </div>
            </div>
          ) : null}

          {step === 4 && generated && createdConn ? (
            <div className="ws-grid">
              <div className="ws-banner">
                <div>
                  <strong>One-time credential issued.</strong> Copy or download this config now — UNRIFT Cloud stores only a SHA-256 hash and will not show this token again.
                </div>
              </div>
              <div className="env-block">
                <div className="env-block-head">
                  <span>{generated.filename}</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <CopyButton value={generated.content} label="configuration" />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => downloadConfig(generated.filename, generated.content)}
                    >
                      Download
                    </button>
                  </div>
                </div>
                <pre className="env-lines" style={{ overflowX: "auto", margin: 0 }}>{generated.content}</pre>
              </div>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--text-secondary)" }}>
                {generated.instructions.map((ins, i) => <li key={i}>{ins}</li>)}
              </ol>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void runTest(createdConn.id)} disabled={busy}>
                  {busy ? "Testing…" : "Run live connection test"}
                </button>
              </div>
            </div>
          ) : null}

          {step === 5 && testResult ? (
            <div className="ws-grid">
              <div className="status-line" style={{ fontWeight: 600 }}>
                <span className={`dot ${testResult.ok ? "dot-success" : "dot-danger"}`} />
                {testResult.ok ? "Connection verified & ready" : "One or more checks failed"}
              </div>
              {testResult.steps.map((s) => (
                <div key={s.check} className="health-row">
                  <div>
                    <strong>{s.check}</strong>
                    <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{s.detail}</div>
                  </div>
                  <span className={s.ok ? "pill pill-success" : "pill pill-danger"}>
                    {s.ok ? `PASS · ${s.latencyMs}ms` : "FAIL"}
                  </span>
                </div>
              ))}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setWizardOpen(false)}>Done</button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {testResult && !wizardOpen ? (
        <section className="ws-card">
          <div className="ws-card-head">
            <h3 className="ws-card-title">Last diagnostic probe</h3>
            <button type="button" className="icon-button" onClick={() => setTestResult(null)}><Icon name="close" size={14} /></button>
          </div>
          {testResult.steps.map((s) => (
            <div key={s.check} className="health-row">
              <div><strong>{s.check}</strong><div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{s.detail}</div></div>
              <span className={s.ok ? "pill pill-success" : "pill pill-danger"}>{s.ok ? `PASS · ${s.latencyMs}ms` : "FAIL"}</span>
            </div>
          ))}
        </section>
      ) : null}

      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead>
            <tr>
              <th>Connection</th>
              <th>Host / Method</th>
              <th>Profile</th>
              <th>Status</th>
              <th>Activity</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {connections.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 32, color: "var(--text-faint)" }}>
                  No external AI connections configured yet. Click <strong>Add connection</strong> to connect a desktop AI, web AI, or autonomous agent.
                </td>
              </tr>
            ) : (
              connections.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div style={{ fontWeight: 560, whiteSpace: "nowrap" }}>{c.name}</div>
                    <div className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)", whiteSpace: "nowrap" }}>
                      {c.tokenPrefix ?? "revoked"}… · {c.scopes.length} scopes
                    </div>
                  </td>
                  <td>
                    <div style={{ whiteSpace: "nowrap" }}>{c.hostLabel}</div>
                    <span className="pill" style={{ marginTop: 3 }}>{c.method}</span>
                  </td>
                  <td><span className="pill">{c.profile}</span></td>
                  <td><span className={statusPill(c.status)}>{c.status}</span></td>
                  <td style={{ maxWidth: 160 }}>
                    <div className="mono" style={{ whiteSpace: "nowrap" }}>
                      {c.requestCount}{c.lastLatencyMs !== null ? ` · ${c.lastLatencyMs}ms` : ""}
                    </div>
                    <div
                      className="mono"
                      title={c.lastOp ?? "Never"}
                      style={{ fontSize: 10.5, color: "var(--text-faint)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                    >
                      {c.lastOp ?? "Never"}
                    </div>
                  </td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "nowrap" }}>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runTest(c.id)}>Test</button>
                      {c.status !== "revoked" ? (
                        <>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void action(c.id, "rotate")}>Rotate</button>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void action(c.id, c.enabled ? "disable" : "enable")}>
                            {c.enabled ? "Disable" : "Enable"}
                          </button>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void action(c.id, "revoke")}>Revoke</button>
                        </>
                      ) : null}
                      <button type="button" className="icon-button" title="Remove" onClick={() => void action(c.id, "remove")}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
