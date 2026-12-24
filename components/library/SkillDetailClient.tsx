"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import {
  AI_HOST_REGISTRY,
  DELIVERY_LABELS,
  DEPLOYMENT_STATUS_LABELS,
} from "@/lib/library/hosts";
import { ORIGIN_LABELS } from "@/lib/library/metadata";
import { resolveLibraryIdentity } from "@/lib/library/identity";
import type { DistributionScope, EnrichedSkill, PluginRecord } from "@/lib/library/types";
import { LibraryIcon } from "./LibraryIcon";
import { SafeMarkdown } from "./SafeMarkdown";

export function SkillDetailClient({
  initialSkill,
  associatedPlugins,
}: {
  initialSkill: EnrichedSkill;
  associatedPlugins: PluginRecord[];
}) {
  const notify = useToast();
  const [skill, setSkill] = useState(initialSkill);
  const [busy, setBusy] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [editing, setEditing] = useState(false);
  const [shortDescription, setShortDescription] = useState(initialSkill.meta.shortDescription);
  const [category, setCategory] = useState(initialSkill.meta.category);
  const [sourceUrl, setSourceUrl] = useState(initialSkill.meta.sourceUrl || "");
  const [distScope, setDistScope] = useState<DistributionScope>(initialSkill.meta.distribution.scope);

  async function patchSkill(payload: Record<string, unknown>, message: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/library/skills/${skill.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        notify({ kind: "error", title: "Could not update skill" });
        return;
      }
      const data = (await res.json()) as { skill: EnrichedSkill };
      setSkill(data.skill);
      setEditing(false);
      notify({ kind: "success", title: message });
    } finally {
      setBusy(false);
    }
  }

  function exportMarkdown() {
    const blob = new Blob([skill.content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${skill.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "skill"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const deploymentByHost = new Map(skill.deployments.map((d) => [d.hostId, d]));

  return (
    <div>
      <Link href="/skills" className="lib-detail-back">
        <Icon name="chevron-left" size={14} /> Back to Skills
      </Link>

      <div className="lib-header-row" style={{ marginBottom: 20 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <LibraryIcon
              slug={resolveLibraryIdentity({ title: skill.title, category: skill.meta.category, tags: skill.tags, sourceUrl: skill.meta.sourceUrl }).slug}
              name={skill.title}
            />
            <h1 className="page-title">{skill.title}</h1>
            <span className="pill">{ORIGIN_LABELS[skill.meta.origin]}</span>
            <span className={skill.meta.enabled ? "pill pill-success" : "pill"}>
              {skill.meta.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>
          <p className="page-sub">{skill.meta.shortDescription}</p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Close editor" : "Edit"}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() =>
              patchSkill(
                { enabled: !skill.meta.enabled },
                skill.meta.enabled ? "Skill disabled" : "Skill enabled",
              )
            }
          >
            {skill.meta.enabled ? "Disable" : "Enable"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={exportMarkdown}>
            <Icon name="download" size={13} /> Export
          </button>
        </div>
      </div>

      {editing ? (
        <section className="lib-panel" style={{ marginBottom: 20, display: "grid", gap: 12 }}>
          <h2 className="lib-panel-title" style={{ marginBottom: 0 }}>Edit Skill Settings</h2>
          <label className="field">
            <span className="field-label">Short description</span>
            <input className="input" value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            <label className="field">
              <span className="field-label">Category</span>
              <input className="input" value={category} onChange={(e) => setCategory(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Source URL</span>
              <input className="input" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://…" />
            </label>
            <label className="field">
              <span className="field-label">Distribution scope</span>
              <select
                className="input"
                value={distScope}
                onChange={(e) => setDistScope(e.target.value as DistributionScope)}
              >
                <option value="all_coding_ais">All compatible coding AIs</option>
                <option value="selected_coding_ais">Selected coding AIs</option>
                <option value="workspace">Workspace</option>
                <option value="project">Project</option>
                <option value="manual_only">Manual installation only</option>
              </select>
            </label>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() =>
                patchSkill(
                  {
                    shortDescription,
                    category,
                    sourceUrl: sourceUrl.trim() || null,
                    distribution: { ...skill.meta.distribution, scope: distScope },
                  },
                  "Skill updated",
                )
              }
            >
              Save changes
            </button>
          </div>
        </section>
      ) : null}

      <div className="lib-detail-grid">
        <div className="lib-detail-main">
          <section className="lib-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h2 className="lib-panel-title" style={{ margin: 0 }}>Operational Content</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowRaw((v) => !v)}>
                {showRaw ? "View rendered" : "View source"}
              </button>
            </div>
            {showRaw ? (
              <pre
                className="mono"
                style={{
                  background: "var(--bg)",
                  border: "1px solid var(--border-faint)",
                  borderRadius: 8,
                  padding: 14,
                  fontSize: 12,
                  lineHeight: 1.55,
                  overflowX: "auto",
                  whiteSpace: "pre-wrap",
                }}
              >
                {skill.content}
              </pre>
            ) : (
              <SafeMarkdown content={skill.content} />
            )}
          </section>

          <section className="lib-panel">
            <h2 className="lib-panel-title">Connected AI Distribution</h2>
            <p style={{ fontSize: 12.5, color: "var(--text-muted)", marginBottom: 12 }}>
              Delivery mechanism and real deployment state per supported coding AI host.
            </p>
            <div>
              {AI_HOST_REGISTRY.map((host) => {
                const dep = deploymentByHost.get(host.id);
                const statusInfo = dep
                  ? DEPLOYMENT_STATUS_LABELS[dep.status]
                  : { label: skill.meta.enabled ? "Discoverable" : "Disabled", tone: "muted" as const };
                const method = dep
                  ? DELIVERY_LABELS[dep.deliveryMethod]
                  : DELIVERY_LABELS[host.supportedSkillDeliveries[0] ?? "remote_access"];
                return (
                  <div key={host.id} className="lib-host-row">
                    <div>
                      <div style={{ color: "var(--text)", fontWeight: 500 }}>{host.label}</div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{method}</div>
                    </div>
                    <span className={statusInfo.tone === "success" ? "pill pill-success" : statusInfo.tone === "warning" ? "pill pill-warning" : statusInfo.tone === "danger" ? "pill pill-danger" : "pill"}>
                      {statusInfo.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <aside className="lib-detail-aside">
          <section className="lib-panel">
            <h2 className="lib-panel-title">Metadata & Provenance</h2>
            <dl className="lib-kv">
              <dt>Origin</dt>
              <dd>{ORIGIN_LABELS[skill.meta.origin]}</dd>
              <dt>Author</dt>
              <dd>{skill.meta.author}</dd>
              <dt>Category</dt>
              <dd>{skill.meta.category}</dd>
              <dt>Version</dt>
              <dd className="mono">{skill.meta.version}</dd>
              <dt>Scope</dt>
              <dd>{skill.scope}</dd>
              <dt>Verification</dt>
              <dd>{skill.verification}</dd>
              <dt>Updated</dt>
              <dd>{new Date(skill.updatedAt).toLocaleDateString()}</dd>
              {skill.meta.sourceUrl ? (
                <>
                  <dt>Source</dt>
                  <dd>
                    <a href={skill.meta.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline", color: "var(--text)" }}>
                      Open source
                    </a>
                  </dd>
                </>
              ) : null}
            </dl>
          </section>

          <section className="lib-panel">
            <h2 className="lib-panel-title">Associated Plugins</h2>
            {associatedPlugins.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-muted)", margin: 0 }}>
                No plugins linked to this skill.
              </p>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {associatedPlugins.map((p) => (
                  <Link key={p.id} href={`/plugins/${p.id}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13, color: "var(--text)" }}>
                    <span>{p.name}</span>
                    <Icon name="chevron-right" size={14} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
