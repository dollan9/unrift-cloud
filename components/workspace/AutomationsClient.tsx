"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { ApprovalRequest, AutomationRule } from "@/lib/workspace/types";

export function AutomationsClient({
  initialApprovals,
  initialAutomations,
}: {
  initialApprovals: ApprovalRequest[];
  initialAutomations: AutomationRule[];
}) {
  const notify = useToast();
  const [approvals, setApprovals] = useState(initialApprovals);
  const [automations, setAutomations] = useState(initialAutomations);
  const [name, setName] = useState("");
  const [eventType, setEventType] = useState("task.blocked");
  const [target, setTarget] = useState("general");

  async function decide(id: string, decision: "approved" | "rejected") {
    const res = await fetch("/api/workspace/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "decide", id, decision }),
    });
    if (res.ok) {
      const { approval } = (await res.json()) as { approval: ApprovalRequest };
      setApprovals((prev) => prev.map((a) => (a.id === id ? approval : a)));
      notify({ kind: "success", title: `Approval ${decision}` });
    }
  }

  async function addAutomation(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const res = await fetch("/api/workspace/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), eventType, actionType: "channel_message", target }),
    });
    if (res.ok) {
      const { automation } = (await res.json()) as { automation: AutomationRule };
      setAutomations((prev) => [...prev, automation]);
      setName("");
      notify({ kind: "success", title: "Automation created" });
    }
  }

  async function toggle(rule: AutomationRule) {
    const res = await fetch("/api/workspace/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle", id: rule.id, enabled: !rule.enabled }),
    });
    if (res.ok) {
      const { automation } = (await res.json()) as { automation: AutomationRule };
      setAutomations((prev) => prev.map((a) => (a.id === rule.id ? automation : a)));
    }
  }

  return (
    <div className="ws-grid-2">
      <section className="ws-card">
        <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Approvals Inbox ({approvals.filter((a) => a.status === "pending").length} pending)</h3>
        {approvals.length === 0 ? (
          <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No approval requests queued.</p>
        ) : (
          approvals.map((a) => (
            <div key={a.id} className="health-row" style={{ flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
                <strong>{a.title}</strong>
                <span className={a.status === "approved" ? "pill pill-success" : a.status === "rejected" ? "pill pill-danger" : "pill pill-warning"}>{a.status}</span>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{a.rationale}</div>
              {a.status === "pending" ? (
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void decide(a.id, "approved")}>Approve</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void decide(a.id, "rejected")}>Reject</button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </section>

      <section className="ws-card">
        <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Event Automations ({automations.length})</h3>
        <form onSubmit={addAutomation} style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
          <input className="input" placeholder="Automation name" value={name} onChange={(e) => setName(e.target.value)} required />
          <div style={{ display: "flex", gap: 6 }}>
            <select className="input" value={eventType} onChange={(e) => setEventType(e.target.value)} style={{ flex: 1 }}>
              <option value="task.blocked">task.blocked</option>
              <option value="task.completed">task.completed</option>
              <option value="handoff.created">handoff.created</option>
              <option value="project.created">project.created</option>
              <option value="approval.requested">approval.requested</option>
            </select>
            <input className="input" placeholder="Channel slug" value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: 120 }} />
          </div>
          <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Add rule</button>
        </form>
        {automations.map((r) => (
          <div key={r.id} className="health-row">
            <div>
              <strong>{r.name}</strong>
              <div className="mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>{r.eventType} → #{r.target} ({r.runCount} runs)</div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void toggle(r)}>
              {r.enabled ? "Pause" : "Resume"}
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
