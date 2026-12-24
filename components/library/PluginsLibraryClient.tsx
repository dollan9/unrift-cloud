"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { ORIGIN_LABELS } from "@/lib/library/metadata";
import { oneLineDescription, resolveLibraryIdentity } from "@/lib/library/identity";
import type {
  ArtifactOrigin,
  PluginLifecycleState,
  PluginRecord,
  PluginRuntimeMode,
  PluginType,
} from "@/lib/library/types";
import { LibraryItem } from "./LibraryItem";
import { LibraryKindNav, LibraryScopeTabs, LibrarySearch } from "./LibraryChrome";

const STORAGE_KEY = "unrift.plugins.library";

const STATE_LABEL: Record<PluginLifecycleState, string> = {
  available: "Available",
  installed: "Installed",
  configured: "Configured",
  connected: "Connected",
  verified: "Verified",
  disabled: "Disabled",
  error: "Error",
};

function pluginActionLabel(plugin: PluginRecord): string | null {
  if (
    plugin.lifecycleState === "connected" ||
    plugin.lifecycleState === "verified" ||
    plugin.lifecycleState === "installed" ||
    plugin.lifecycleState === "configured"
  ) {
    return "Manage";
  }
  return null;
}

export function PluginsLibraryClient({
  initialPlugins,
}: {
  initialPlugins: PluginRecord[];
}) {
  const notify = useToast();
  const [plugins, setPlugins] = useState<PluginRecord[]>(initialPlugins);
  const [tab, setTab] = useState<"all" | "created">("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [shortDescription, setShortDescription] = useState("");
  const [publisher, setPublisher] = useState("Custom");
  const [origin, setOrigin] = useState<ArtifactOrigin>("manual");
  const [pluginType, setPluginType] = useState<PluginType>("mcp");
  const [runtimeMode, setRuntimeMode] = useState<PluginRuntimeMode>("local");
  const [sourceUrl, setSourceUrl] = useState("");
  const [documentation, setDocumentation] = useState("");

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { tab?: string; search?: string; expandedId?: string | null };
        if (parsed.tab === "created") setTab("created");
        if (typeof parsed.search === "string") setSearch(parsed.search);
        if (typeof parsed.expandedId === "string") setExpandedId(parsed.expandedId);
      }
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ tab, search, expandedId }));
  }, [tab, search, expandedId, hydrated]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plugins
      .filter((p) => (tab === "created" ? p.isCreated : true))
      .filter((p) => {
        if (!q) return true;
        const identity = resolveLibraryIdentity({
          title: p.name,
          slug: p.slug,
          publisher: p.publisher,
          sourceUrl: p.sourceUrl,
        });
        return `${p.name} ${p.shortDescription} ${p.publisher} ${p.pluginType} ${identity.category} ${identity.slug} ${p.capabilities.join(" ")}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [plugins, tab, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, PluginRecord[]>();
    for (const plugin of filtered) {
      const identity = resolveLibraryIdentity({
        title: plugin.name,
        slug: plugin.slug,
        publisher: plugin.publisher,
        sourceUrl: plugin.sourceUrl,
      });
      const list = map.get(identity.category) ?? [];
      list.push(plugin);
      map.set(identity.category, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  async function refresh() {
    const res = await fetch("/api/library/plugins", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { plugins: PluginRecord[] };
      setPlugins(data.plugins);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/library/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          shortDescription: shortDescription.trim() || undefined,
          publisher: publisher.trim() || "Custom",
          origin,
          pluginType,
          runtimeMode,
          sourceUrl: sourceUrl.trim() || null,
          documentation: documentation.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        notify({ kind: "error", title: err.error || "Could not register plugin" });
        return;
      }
      setName("");
      setShortDescription("");
      setSourceUrl("");
      setDocumentation("");
      setAddOpen(false);
      await refresh();
      notify({ kind: "success", title: "Plugin registered in library" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="lib-page">
      <header className="lib-page-head">
        <h1 className="lib-page-title">Plugins</h1>
        <div className="lib-page-tools">
          <LibrarySearch value={search} onChange={setSearch} placeholder="Search plugins" label="Search plugins" />
          <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
            Add
          </button>
        </div>
      </header>

      <LibraryKindNav />
      <LibraryScopeTabs allLabel="All Plugins" createdLabel="Created Plugins" tab={tab} onTab={setTab} />

      {filtered.length === 0 ? (
        <div className="lib-empty">
          <p>{tab === "created" ? "No created plugins yet." : search ? "No plugins match this search." : "No plugins in the library yet."}</p>
        </div>
      ) : (
        grouped.map(([group, items]) => (
          <section key={group} className="lib-group">
            {grouped.length > 1 ? <h2 className="lib-group-title">{group}</h2> : null}
            <div className="lib-grid" role="list">
              {items.map((plugin) => {
                const identity = resolveLibraryIdentity({
                  title: plugin.name,
                  slug: plugin.slug,
                  publisher: plugin.publisher,
                  sourceUrl: plugin.sourceUrl,
                });
                const expanded = expandedId === plugin.id;
                const actionLabel = pluginActionLabel(plugin);
                return (
                  <LibraryItem
                    key={plugin.id}
                    id={plugin.id}
                    title={plugin.name}
                    description={oneLineDescription(plugin.shortDescription)}
                    iconSlug={identity.slug}
                    expanded={expanded}
                    onToggle={() => setExpandedId(expanded ? null : plugin.id)}
                    detailHref={`/plugins/${plugin.id}`}
                    action={
                      actionLabel ? (
                        <a href={`/plugins/${plugin.id}`} className="lib-entry-action">
                          {actionLabel}
                        </a>
                      ) : null
                    }
                    preview={
                      <div className="lib-preview">
                        <p>{plugin.shortDescription}</p>
                        <p className="lib-preview-meta">
                          {ORIGIN_LABELS[plugin.origin]} · {plugin.publisher} · {STATE_LABEL[plugin.lifecycleState]}
                        </p>
                      </div>
                    }
                  />
                );
              })}
            </div>
          </section>
        ))
      )}

      {addOpen ? (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Add Plugin">
          <form onSubmit={handleCreate} className="dialog" style={{ width: "min(540px, calc(100vw - 32px))" }}>
            <div className="dialog-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="dialog-title">Add Plugin</h2>
              <button type="button" className="icon-button" onClick={() => setAddOpen(false)} aria-label="Close dialog">
                <Icon name="close" size={15} />
              </button>
            </div>

            <div className="dialog-body" style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label className="field">
                  <span className="field-label">Origin</span>
                  <select className="input" value={origin} onChange={(e) => setOrigin(e.target.value as ArtifactOrigin)}>
                    <option value="manual">Created manually</option>
                    <option value="ai_created">AI-created</option>
                    <option value="imported">Imported</option>
                    <option value="third_party">Third-party</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Publisher</span>
                  <input className="input" value={publisher} onChange={(e) => setPublisher(e.target.value)} />
                </label>
              </div>

              <label className="field">
                <span className="field-label">Plugin name</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
              </label>

              <label className="field">
                <span className="field-label">Short description</span>
                <input className="input" value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} />
              </label>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label className="field">
                  <span className="field-label">Type</span>
                  <select className="input" value={pluginType} onChange={(e) => setPluginType(e.target.value as PluginType)}>
                    <option value="mcp">MCP Server</option>
                    <option value="integration">Integration</option>
                    <option value="extension">Extension</option>
                    <option value="cli">CLI Bridge</option>
                    <option value="remote">Remote</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Runtime</span>
                  <select className="input" value={runtimeMode} onChange={(e) => setRuntimeMode(e.target.value as PluginRuntimeMode)}>
                    <option value="local">Local</option>
                    <option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option>
                  </select>
                </label>
              </div>

              <label className="field">
                <span className="field-label">Source URL</span>
                <input className="input" type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
              </label>

              <label className="field">
                <span className="field-label">Documentation</span>
                <textarea className="input" rows={4} value={documentation} onChange={(e) => setDocumentation(e.target.value)} />
              </label>
            </div>

            <div className="dialog-foot" style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                {saving ? "Saving…" : "Register Plugin"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
