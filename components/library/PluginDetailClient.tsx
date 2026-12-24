"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
import type { EnrichedSkill, PluginRecord } from "@/lib/library/types";
import { LibraryIcon } from "./LibraryIcon";
import { SafeMarkdown } from "./SafeMarkdown";

export function PluginDetailClient({
  initialPlugin,
  associatedSkills,
}: {
  initialPlugin: PluginRecord;
  associatedSkills: EnrichedSkill[];
}) {
  const router = useRouter();
  const notify = useToast();
  const [plugin, setPlugin] = useState(initialPlugin);
  const [busy, setBusy] = useState(false);

  async function patchPlugin(payload: Record<string, unknown>, message: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/library/plugins/${plugin.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        notify({ kind: "error", title: "Could not update plugin" });
        return;
      }
      const data = (await res.json()) as { plugin: PluginRecord };
      setPlugin(data.plugin);
      notify({ kind: "success", title: message });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (!window.confirm(`Remove "${plugin.name}" from the UNRIFT plugin registry?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/library/plugins/${plugin.id}`, { method: "DELETE" });
      if (res.ok) {
        notify({ kind: "success", title: "Plugin removed" });
        router.push("/plugins");
        router.refresh();
      } else {
        notify({ kind: "error", title: "Could not remove plugin" });
      }
    } finally {
      setBusy(false);
    }
  }

  const deploymentByHost = new Map(plugin.deployments.map((d) => [d.hostId, d]));

  return (
    <div>
      <Link href="/plugins" className="lib-detail-back">
        <Icon name="chevron-left" size={14} /> Back to Plugins
      </Link>

      <div className="lib-header-row" style={{ marginBottom: 20 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <LibraryIcon
              slug={resolveLibraryIdentity({ title: plugin.name, slug: plugin.slug, publisher: plugin.publisher, sourceUrl: plugin.sourceUrl }).slug}
              name={plugin.name}
            />
            <h1 className="page-title">{plugin.name}</h1>
            <span className="pill">{ORIGIN_LABELS[plugin.origin]}</span>
            <span
              className={
                !plugin.enabled
                  ? "pill"
                  : plugin.lifecycleState === "installed" ||
                      plugin.lifecycleState === "configured" ||
                      plugin.lifecycleState === "connected" ||
                      plugin.lifecycleState === "verified"
                    ? "pill pill-success"
                    : plugin.lifecycleState === "error"
                      ? "pill pill-danger"
                      : "pill"
              }
            >
              {plugin.enabled
                ? plugin.lifecycleState.charAt(0).toUpperCase() + plugin.lifecycleState.slice(1)
                : "Disabled"}
            </span>
          </div>
          <p className="page-sub">{plugin.shortDescription}</p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() =>
              patchPlugin(
                { enabled: !plugin.enabled },
                plugin.enabled ? "Plugin disabled" : "Plugin enabled",
              )
            }
          >
            {plugin.enabled ? "Disable" : "Enable"}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={handleRemove}
          >
            Remove
          </button>
        </div>
      </div>

      <div className="lib-detail-grid">
        <div className="lib-detail-main">
          <section className="lib-panel">
            <h2 className="lib-panel-title">Documentation</h2>
            <SafeMarkdown content={plugin.documentation} />
          </section>

          {plugin.capabilities.length > 0 ? (
            <section className="lib-panel">
              <h2 className="lib-panel-title">Exposed Capabilities</h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {plugin.capabilities.map((cap) => (
                  <code key={cap} className="pill mono" style={{ fontSize: 11.5 }}>{cap}</code>
                ))}
              </div>
            </section>
          ) : null}

          <section className="lib-panel">
            <h2 className="lib-panel-title">Connected AI Distribution</h2>
            <p style={{ fontSize: 12.5, color: "var(--text-muted)", marginBottom: 12 }}>
              Delivery mechanism and honest installation status per supported host.
            </p>
            <div>
              {AI_HOST_REGISTRY.filter((h) => plugin.supportedHosts.includes(h.id)).map((host) => {
                const dep = deploymentByHost.get(host.id);
                const statusInfo = dep
                  ? DEPLOYMENT_STATUS_LABELS[dep.status]
                  : { label: plugin.enabled ? "Discoverable" : "Disabled", tone: "muted" as const };
                const method = dep
                  ? DELIVERY_LABELS[dep.deliveryMethod]
                  : DELIVERY_LABELS[host.supportedPluginDeliveries[0] ?? "remote_access"];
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
              <dd>{ORIGIN_LABELS[plugin.origin]}</dd>
              <dt>Publisher</dt>
              <dd>{plugin.publisher}</dd>
              <dt>Type</dt>
              <dd>{plugin.pluginType.toUpperCase()}</dd>
              <dt>Runtime</dt>
              <dd>{plugin.runtimeMode}</dd>
              <dt>Version</dt>
              <dd className="mono">{plugin.version}</dd>
              <dt>Status</dt>
              <dd>{plugin.lifecycleState}</dd>
              <dt>Verification</dt>
              <dd>{plugin.verification}</dd>
              <dt>OS</dt>
              <dd>{plugin.supportedOs.join(", ") || "All"}</dd>
              <dt>Updated</dt>
              <dd>{new Date(plugin.updatedAt).toLocaleDateString()}</dd>
              {plugin.sourceUrl ? (
                <>
                  <dt>Source</dt>
                  <dd>
                    <a href={plugin.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline", color: "var(--text)" }}>
                      Open repository
                    </a>
                  </dd>
                </>
              ) : null}
            </dl>
          </section>

          {plugin.requiredPermissions.length > 0 ? (
            <section className="lib-panel">
              <h2 className="lib-panel-title">Required Permissions</h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {plugin.requiredPermissions.map((perm) => (
                  <code key={perm} className="pill mono" style={{ fontSize: 11 }}>{perm}</code>
                ))}
              </div>
            </section>
          ) : null}

          <section className="lib-panel">
            <h2 className="lib-panel-title">Associated Skills</h2>
            {associatedSkills.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-muted)", margin: 0 }}>
                No skills linked to this plugin.
              </p>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {associatedSkills.map((s) => (
                  <Link key={s.id} href={`/skills/${s.id}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13, color: "var(--text)" }}>
                    <span>{s.title}</span>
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
