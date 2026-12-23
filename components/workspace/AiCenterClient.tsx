"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { AssistantRecord, AssistantStatus, Handoff } from "@/lib/workspace/types";

function statusClass(s: AssistantStatus) {
  if (s === "connected" || s === "available" || s === "running") return "pill pill-success";
  if (s === "assigned" || s === "waiting") return "pill pill-warning";
  if (s === "blocked" || s === "disconnected") return "pill pill-danger";
  return "pill";
}

export function AiCenterClient({
  initialAssistants,
  handoffs,
}: {
  initialAssistants: AssistantRecord[];
  handoffs: Handoff[];
}) {
  const notify = useToast();
  const [assistants, setAssistants] = useState(initialAssistants);
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [integrationType, setIntegrationType] = useState<AssistantRecord["integrationType"]>("mcp");

  async function register(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !host.trim()) return;
    const res = await fetch("/api/workspace/assistants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), host: host.trim(), integrationType, status: "registered" }),
    });
    if (res.ok) {
      const { assistant } = (await res.json()) as { assistant: AssistantRecord };
      setAssistants((prev) => [...prev.filter((a) => a.id !== assistant.id), assistant]);
      setName("");
      setHost("");
      notify({ kind: "success", title: "Assistant registered", message: "Status remains 'registered' until live activity is reported." });
    }
  }

  return (
    <div className="ws-grid">
      <div className="ws-banner ws-banner-info">
        <div>
          <strong>Truthful execution reporting:</strong> Registering an assistant does not imply it is connected or running.
          Usage metrics are shown only when reported by the host.
        </div>
      </div>

      <form onSubmit={register} className="ws-card">
        <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Register compatible assistant</h3>
        <div className="ws-grid-4">
          <input className="input" placeholder="Assistant name (e.g. Claude Code)" value={name} onChange={(e) => setName(e.target.value)} required />
          <input className="input" placeholder="Host app (e.g. CLI, IDE)" value={host} onChange={(e) => setHost(e.target.value)} required />
          <select className="input" value={integrationType} onChange={(e) => setIntegrationType(e.target.value as AssistantRecord["integrationType"])}>
            <option value="mcp">mcp</option>
            <option value="code-mode">code-mode</option>
            <option value="cli">cli</option>
            <option value="api">api</option>
            <option value="manual">manual</option>
          </select>
          <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Register</button>
        </div>
      </form>

      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead><tr><th>Assistant</th><th>Host</th><th>Integration</th><th>Status</th><th>Last activity</th></tr></thead>
          <tbody>
            {assistants.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>No assistants registered yet.</td></tr>
            ) : (
              assistants.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 550 }}>{a.name}</td>
                  <td>{a.host}</td>
                  <td className="mono">{a.integrationType}</td>
                  <td><span className={statusClass(a.status)}>{a.status}</span></td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{a.lastActivityAt ?? "Never"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <section className="ws-card">
        <h3 className="ws-card-title" style={{ marginBottom: 8 }}>Recent Cross-Assistant Handoffs ({handoffs.length})</h3>
        {handoffs.length === 0 ? (
          <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No handoffs recorded yet.</p>
        ) : (
          handoffs.slice(0, 8).map((h) => (
            <div key={h.id} className="health-row">
              <div>
                <strong>{h.sourceAssistant}</strong> → {h.targetAssistant ?? "Next authorized assistant"} (v{h.version})
                <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{h.currentState.slice(0, 120)}</div>
              </div>
              <span className="mono" style={{ fontSize: 11 }}>{h.projectId}</span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
