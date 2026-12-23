"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppDetailDrawer, type SimpleProject } from "@/components/connect/AppDetailDrawer";
import { AppLogo } from "@/components/connect/AppLogo";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { CONNECT_CATEGORIES } from "@/lib/connect/catalog-native";
import type {
  ConnectAccessMode,
  ConnectCatalogApp,
  ConnectCategory,
  ConnectCustomConnector,
  ConnectExecutionRecord,
  ConnectProjectBinding,
  ConnectProviderRecord,
  ConnectWebhookEventRecord,
  ConnectWorkspacePolicy,
  SafeConnectAccount,
} from "@/lib/connect/types";

type TabId = "discover" | "connected" | "shared" | "custom" | "activity";

const CATEGORY_LABEL = new Map<string, string>(
  CONNECT_CATEGORIES.map((c) => [c.id, c.label]),
);

const SOURCE_BADGE: Record<string, string> = {
  native: "Official",
  remote_mcp: "MCP Registry",
  apis_guru: "OpenAPI",
  nango_oss: "Template",
  composio: "Composio",
  nango: "Nango",
  custom_http: "Custom",
  local_mcp: "Local MCP",
};

interface CatalogCounts {
  totalApps: number;
  totalActions: number;
  managedAuthApps: number;
  categoryCounts: Record<string, number>;
  lastCatalogSyncAt: string | null;
}

export function ConnectMarketplaceClient({
  initialCatalog,
  initialTotal,
  initialCounts,
  initialAccounts,
  initialProviders,
  initialPolicy,
  initialCustomConnectors,
  initialBindings,
  projects,
}: {
  initialCatalog: ConnectCatalogApp[];
  initialTotal: number;
  initialCounts: CatalogCounts;
  initialAccounts: SafeConnectAccount[];
  initialProviders: ConnectProviderRecord[];
  initialPolicy: ConnectWorkspacePolicy;
  initialCustomConnectors: ConnectCustomConnector[];
  initialBindings: ConnectProjectBinding[];
  projects: SimpleProject[];
}) {
  const toast = useToast();

  // Primary UI state
  const [tab, setTab] = useState<TabId>("discover");
  const [apps, setApps] = useState<ConnectCatalogApp[]>(initialCatalog);
  const [total, setTotal] = useState<number>(initialTotal);
  const [counts, setCounts] = useState<CatalogCounts>(initialCounts);
  const [accounts, setAccounts] = useState<SafeConnectAccount[]>(initialAccounts);
  const [providers, setProviders] = useState<ConnectProviderRecord[]>(initialProviders);
  const [policy, setPolicy] = useState<ConnectWorkspacePolicy>(initialPolicy);
  const [customConnectors, setCustomConnectors] = useState<ConnectCustomConnector[]>(initialCustomConnectors);
  const [bindings, setBindings] = useState<ConnectProjectBinding[]>(initialBindings);

  // Discovery Filters & Pagination
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [authFilter, setAuthFilter] = useState("all");
  const [connectedOnly, setConnectedOnly] = useState(false);
  const [sort, setSort] = useState<"recommended" | "actions" | "name">("recommended");
  const [offset, setOffset] = useState(0);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Drawers & Modals
  const [selectedApp, setSelectedApp] = useState<ConnectCatalogApp | null>(null);
  const closeApp = useCallback(() => setSelectedApp(null), []);
  const [adminOpen, setAdminOpen] = useState(false);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);

  // Custom connector form
  const [customName, setCustomName] = useState("");
  const [customKind, setCustomKind] = useState<ConnectCustomConnector["kind"]>("remote_mcp");
  const [customUrl, setCustomUrl] = useState("");
  const [customToken, setCustomToken] = useState("");
  const [customCategory, setCustomCategory] = useState<ConnectCategory>("custom");
  const [customDescription, setCustomDescription] = useState("");
  const [customSpecJson, setCustomSpecJson] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);

  // Admin: provider credentials & gateway test
  const [providerKindInput, setProviderKindInput] = useState<"composio" | "nango">("composio");
  const [providerKeyInput, setProviderKeyInput] = useState("");
  const [savingProvider, setSavingProvider] = useState(false);
  const [testActionId, setTestActionId] = useState("github:list_repos");
  const [testArgsJson, setTestArgsJson] = useState("{}");
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testingGateway, setTestingGateway] = useState(false);

  // Activity lazy load
  const [executions, setExecutions] = useState<ConnectExecutionRecord[]>([]);
  const [webhooks, setWebhooks] = useState<ConnectWebhookEventRecord[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(false);

  const pageSize = 48;
  const didMountRef = useRef(false);

  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.status !== "revoked"),
    [accounts],
  );
  const connectedSlugSet = useMemo(
    () => new Set(activeAccounts.filter((a) => a.status === "connected").map((a) => a.appSlug)),
    [activeAccounts],
  );
  const sharedAccounts = useMemo(
    () => activeAccounts.filter((a) => a.enabled),
    [activeAccounts],
  );

  const fetchCatalog = useCallback(
    async (opts?: { nextOffset?: number; append?: boolean }) => {
      const targetOffset = opts?.nextOffset ?? 0;
      setLoadingCatalog(true);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (category !== "all") params.set("category", category);
        if (sourceFilter !== "all") params.set("providerKind", sourceFilter);
        if (authFilter !== "all") params.set("authMethod", authFilter);
        if (connectedOnly) params.set("connectedOnly", "true");
        params.set("sort", sort);
        params.set("limit", String(pageSize));
        params.set("offset", String(targetOffset));

        const res = await fetch(`/api/connect/catalog?${params.toString()}`, { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as {
          apps: ConnectCatalogApp[];
          total: number;
          counts: CatalogCounts;
        };
        setApps((prev) => (opts?.append ? [...prev, ...json.apps] : json.apps));
        setTotal(json.total);
        setCounts(json.counts);
        setOffset(targetOffset);
      } finally {
        setLoadingCatalog(false);
      }
    },
    [query, category, sourceFilter, authFilter, connectedOnly, sort],
  );

  // Live filter & debounced search
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchCatalog({ nextOffset: 0, append: false });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [fetchCatalog]);

  const reloadWorkspaceState = useCallback(async () => {
    const [accRes, bindRes, custRes, provRes, polRes] = await Promise.all([
      fetch("/api/connect/accounts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/connect/bindings", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/connect/custom", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/connect/providers", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/connect/policy", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ]);
    if (accRes?.accounts) setAccounts(accRes.accounts);
    if (bindRes?.bindings) setBindings(bindRes.bindings);
    if (custRes?.connectors) setCustomConnectors(custRes.connectors);
    if (provRes?.providers) setProviders(provRes.providers);
    if (polRes?.policy) setPolicy(polRes.policy);
    await fetchCatalog({ nextOffset: 0, append: false });
  }, [fetchCatalog]);

  useEffect(() => {
    if (tab !== "activity") return;
    let cancelled = false;
    setLoadingActivity(true);
    fetch("/api/connect/activity?limit=50", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { executions?: ConnectExecutionRecord[]; webhooks?: ConnectWebhookEventRecord[] } | null) => {
        if (!cancelled && json) {
          setExecutions(json.executions ?? []);
          setWebhooks(json.webhooks ?? []);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingActivity(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  async function handleRefreshCatalog() {
    setRefreshingCatalog(true);
    try {
      const res = await fetch("/api/connect/catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as {
        error?: string;
        providersSynced?: string[];
        counts?: CatalogCounts;
        providers?: ConnectProviderRecord[];
      };
      if (!res.ok) throw new Error(json.error ?? "Refresh failed");
      if (json.providers) setProviders(json.providers);
      if (json.counts) setCounts(json.counts);
      await fetchCatalog({ nextOffset: 0, append: false });
      toast({
        title: "Catalog refreshed",
        message: `${(json.counts?.totalApps ?? counts.totalApps).toLocaleString("en-US")} integrations synchronized.`,
        kind: "success",
      });
    } catch (err) {
      toast({
        title: "Refresh failed",
        message: err instanceof Error ? err.message : "Could not sync upstream catalogs",
        kind: "error",
      });
    } finally {
      setRefreshingCatalog(false);
    }
  }

  async function handleCreateCustom(e: React.FormEvent) {
    e.preventDefault();
    setSavingCustom(true);
    try {
      let openapiSpec: Record<string, unknown> | undefined;
      if (customSpecJson.trim()) {
        openapiSpec = JSON.parse(customSpecJson.trim()) as Record<string, unknown>;
      }
      const res = await fetch("/api/connect/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: customName.trim(),
          kind: customKind,
          endpointUrl: customUrl.trim(),
          category: customCategory,
          description: customDescription.trim(),
          bearerToken: customToken.trim() || undefined,
          openapiSpec,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to create custom connector");
      setCustomName("");
      setCustomUrl("");
      setCustomToken("");
      setCustomDescription("");
      setCustomSpecJson("");
      toast({ title: "Custom connector added", kind: "success" });
      await reloadWorkspaceState();
    } catch (err) {
      toast({
        title: "Could not add connector",
        message: err instanceof Error ? err.message : "Invalid input",
        kind: "error",
      });
    } finally {
      setSavingCustom(false);
    }
  }

  async function handleDeleteCustom(id: string) {
    try {
      const res = await fetch(`/api/connect/custom?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      toast({ title: "Custom connector removed", kind: "info" });
      await reloadWorkspaceState();
    } catch (err) {
      toast({
        title: "Remove failed",
        message: err instanceof Error ? err.message : "Error",
        kind: "error",
      });
    }
  }

  async function handleAccountPatch(id: string, body: Record<string, unknown>, msg: string) {
    try {
      const res = await fetch(`/api/connect/accounts/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { error?: string; verification?: { ok: boolean; detail: string } };
      if (!res.ok) throw new Error(json.error ?? "Update failed");
      toast({ title: msg, message: json.verification?.detail, kind: "success" });
      await reloadWorkspaceState();
    } catch (err) {
      toast({
        title: "Update failed",
        message: err instanceof Error ? err.message : "Error",
        kind: "error",
      });
    }
  }

  async function handleSaveProvider(e: React.FormEvent) {
    e.preventDefault();
    setSavingProvider(true);
    try {
      const res = await fetch("/api/connect/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: providerKindInput,
          apiKey: providerKeyInput.trim(),
          syncCatalog: true,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Provider configuration failed");
      setProviderKeyInput("");
      toast({ title: `${providerKindInput} configured & synced`, kind: "success" });
      await reloadWorkspaceState();
    } catch (err) {
      toast({
        title: "Configuration failed",
        message: err instanceof Error ? err.message : "Error",
        kind: "error",
      });
    } finally {
      setSavingProvider(false);
    }
  }

  async function handlePolicyPatch(patch: Partial<ConnectWorkspacePolicy>) {
    try {
      const res = await fetch("/api/connect/policy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { policy?: ConnectWorkspacePolicy; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to update policy");
      if (json.policy) setPolicy(json.policy);
      toast({ title: "Workspace policy updated", kind: "success" });
    } catch (err) {
      toast({ title: "Policy update failed", message: err instanceof Error ? err.message : "Error", kind: "error" });
    }
  }

  async function handleRunGatewayTest(e: React.FormEvent) {
    e.preventDefault();
    setTestingGateway(true);
    setTestResult(null);
    try {
      const parsedArgs = testArgsJson.trim() ? (JSON.parse(testArgsJson.trim()) as Record<string, unknown>) : {};
      const res = await fetch("/api/connect/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: testActionId.trim(), args: parsedArgs }),
      });
      const json = await res.json();
      setTestResult(JSON.stringify(json, null, 2));
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : "Execution failed");
    } finally {
      setTestingGateway(false);
    }
  }

  const showRecommendedStrip =
    tab === "discover" &&
    !query.trim() &&
    category === "all" &&
    sourceFilter === "all" &&
    authFilter === "all" &&
    !connectedOnly &&
    sort === "recommended" &&
    apps.length >= 6;

  const recommendedApps = useMemo(() => {
    if (!showRecommendedStrip) return [];
    const flagshipOrder = [
      "github",
      "gmail",
      "slack",
      "linear",
      "notion",
      "google-drive",
      "vercel",
      "supabase",
      "stripe",
      "figma",
    ];
    const picked: ConnectCatalogApp[] = [];
    for (const slug of flagshipOrder) {
      const found = apps.find((a) => a.slug === slug);
      if (found) picked.push(found);
      if (picked.length === 4) break;
    }
    for (const app of apps) {
      if (picked.length >= 4) break;
      if (!picked.some((p) => p.slug === app.slug)) picked.push(app);
    }
    return picked;
  }, [showRecommendedStrip, apps]);

  const recommendedSlugSet = useMemo(
    () => new Set(recommendedApps.map((a) => a.slug)),
    [recommendedApps],
  );
  const gridApps = useMemo(
    () => (showRecommendedStrip ? apps.filter((a) => !recommendedSlugSet.has(a.slug)) : apps),
    [showRecommendedStrip, apps, recommendedSlugSet],
  );
  const sortedCategories = useMemo(() => {
    return [...CONNECT_CATEGORIES]
      .filter((c) => c.id !== "all")
      .sort((a, b) => (counts.categoryCounts[b.id] ?? 0) - (counts.categoryCounts[a.id] ?? 0));
  }, [counts.categoryCounts]);

  const hasActiveFilters =
    Boolean(query.trim()) || category !== "all" || sourceFilter !== "all" || authFilter !== "all" || connectedOnly;

  return (
    <>
      <PageHeader
        title="Integrations"
        subtitle="Bring the apps you use into your AI workspace."
      >
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdminOpen(true)}>
          <Icon name="settings" size={13} />
          Settings
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab("custom")}>
          <Icon name="plus" size={13} />
          Add custom integration
        </button>
      </PageHeader>

      <div className="page-body">
        <div className="mkt-shell">
          {/* Top navigation bar */}
          <div className="mkt-topbar">
            <nav className="mkt-tabs" aria-label="Integrations views">
              <button
                type="button"
                className="mkt-tab"
                data-active={tab === "discover"}
                onClick={() => setTab("discover")}
              >
                <Icon name="globe" size={13} />
                Discover
                <span className="mkt-tab-count">{counts.totalApps.toLocaleString("en-US")}</span>
              </button>
              <button
                type="button"
                className="mkt-tab"
                data-active={tab === "connected"}
                onClick={() => setTab("connected")}
              >
                <Icon name="plug" size={13} />
                Connected
                <span className="mkt-tab-count">{activeAccounts.length}</span>
              </button>
              <button
                type="button"
                className="mkt-tab"
                data-active={tab === "shared"}
                onClick={() => setTab("shared")}
              >
                <Icon name="ai" size={13} />
                Shared
                <span className="mkt-tab-count">{sharedAccounts.length}</span>
              </button>
              <button
                type="button"
                className="mkt-tab"
                data-active={tab === "custom"}
                onClick={() => setTab("custom")}
              >
                <Icon name="code" size={13} />
                Custom
                <span className="mkt-tab-count">{customConnectors.length}</span>
              </button>
              <button
                type="button"
                className="mkt-tab"
                data-active={tab === "activity"}
                onClick={() => setTab("activity")}
              >
                <Icon name="activity" size={13} />
                Activity
              </button>
            </nav>

            <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: "var(--text-muted)" }}>
              {counts.lastCatalogSyncAt ? (
                <span>Updated {counts.lastCatalogSyncAt.slice(0, 10)}</span>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={refreshingCatalog}
                onClick={handleRefreshCatalog}
              >
                <Icon name="refresh" size={12} />
                {refreshingCatalog ? "Syncing..." : "Refresh"}
              </button>
            </div>
          </div>

          {/* ── DISCOVER TAB ──────────────────────────────────────────────── */}
          {tab === "discover" ? (
            <>
              <div className="mkt-searchbar">
                <div className="mkt-search-wrap">
                  <span className="mkt-search-icon">
                    <Icon name="search" size={15} />
                  </span>
                  <input
                    type="search"
                    className="mkt-search-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search apps and services…"
                    aria-label="Search integrations"
                  />
                </div>

                {hasActiveFilters ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setQuery("");
                      setCategory("all");
                      setSourceFilter("all");
                      setAuthFilter("all");
                      setConnectedOnly(false);
                    }}
                  >
                    Clear filters
                  </button>
                ) : null}

                <button
                  type="button"
                  className="btn btn-secondary mkt-mobile-filters" aria-expanded={mobileFiltersOpen} aria-controls="integration-filters"
                  onClick={() => setMobileFiltersOpen((v) => !v)}
                >
                  <Icon name="settings" size={13} />
                  Filters
                </button>
              </div>

              <div className="mkt-categories" aria-label="Browse by category">
                <button type="button" className="mkt-category" data-active={category === "all"} aria-pressed={category === "all"} onClick={() => setCategory("all")}>All apps</button>
                {sortedCategories.filter((c) => (counts.categoryCounts[c.id] ?? 0) > 0).slice(0, 9).map((c) => (
                  <button key={c.id} type="button" className="mkt-category" data-active={category === c.id} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>{c.label}</button>
                ))}
              </div>
              <div className="mkt-layout">
                <div className="mkt-main">
                  {recommendedApps.length > 0 ? (
                    <section>
                      <div className="mkt-section-head">
                        <h2 className="mkt-section-title">Popular apps</h2>
                        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          Explore popular tools
                        </span>
                      </div>
                      <div className="mkt-featured-strip">
                        {recommendedApps.map((app) => {
                          const isConnected = connectedSlugSet.has(app.slug);
                          const hasAccount = activeAccounts.some((account) => account.appSlug === app.slug);
                          return (
                            <button
                              key={`rec-${app.slug}`}
                              type="button"
                              className="mkt-card"
                              onClick={() => setSelectedApp(app)}
                            >
                              <div className="mkt-card-top">
                                <div className="mkt-card-id">
                                  <AppLogo slug={app.slug} name={app.name} logoUrl={app.logoUrl} size={38} />
                                  <div style={{ minWidth: 0 }}>
                                    <div className="mkt-card-title">{app.name}</div>
                                    <div className="mkt-card-cat">{CATEGORY_LABEL.get(app.category) ?? app.category}</div>
                                  </div>
                                </div>
                                {isConnected ? (
                                  <span className="mkt-status-dot" data-state="connected">
                                    Connected
                                  </span>
                                ) : null}
                              </div>
                              <p className="mkt-card-desc">{app.description}</p>
                              <div className="mkt-card-foot"><span>{hasAccount && !isConnected ? "Needs attention" : ""}</span><span className="mkt-card-action">{hasAccount ? "Manage" : "Connect"} <Icon name="chevron-right" size={13} /></span></div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  <section>
                    <div className="mkt-section-head">
                      <h2 className="mkt-section-title">
                        {hasActiveFilters
                          ? "Matching integrations"
                          : showRecommendedStrip
                            ? "More integrations"
                            : "All integrations"}
                      </h2>
                      <span style={{ fontSize: 12, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                        {loadingCatalog ? "Updating..." : `${total.toLocaleString("en-US")} results`}
                      </span>
                    </div>

                    {gridApps.length === 0 ? (
                      <div
                        style={{
                          padding: "36px 20px",
                          textAlign: "center",
                          borderRadius: "var(--radius-lg)",
                          border: "1px dashed var(--border-strong)",
                          color: "var(--text-muted)",
                        }}
                      >
                        <p style={{ margin: "0 0 12px", fontSize: 13.5 }}>
                          No integrations matched your current search or filter selection.
                        </p>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setQuery("");
                            setCategory("all");
                            setSourceFilter("all");
                            setAuthFilter("all");
                            setConnectedOnly(false);
                          }}
                        >
                          Reset filters
                        </button>
                      </div>
                    ) : (
                      <div className="mkt-grid">
                        {gridApps.map((app) => {
                          const isConnected = connectedSlugSet.has(app.slug);
                          const hasAccount = activeAccounts.some((account) => account.appSlug === app.slug);
                          return (
                            <button
                              key={app.slug}
                              type="button"
                              className="mkt-card"
                              onClick={() => setSelectedApp(app)}
                            >
                              <div className="mkt-card-top">
                                <div className="mkt-card-id">
                                  <AppLogo slug={app.slug} name={app.name} logoUrl={app.logoUrl} size={36} />
                                  <div style={{ minWidth: 0 }}>
                                    <div className="mkt-card-title">{app.name}</div>
                                    <div className="mkt-card-cat">{CATEGORY_LABEL.get(app.category) ?? app.category}</div>
                                  </div>
                                </div>
                                {isConnected ? (
                                  <span className="mkt-status-dot" data-state="connected">
                                    Connected
                                  </span>
                                ) : null}
                              </div>

                              <p className="mkt-card-desc">
                                {app.description || `${app.name} connector.`}
                              </p>

                              <div className="mkt-card-foot"><span>{hasAccount && !isConnected ? "Needs attention" : ""}</span><span className="mkt-card-action">{hasAccount ? "Manage" : "Connect"} <Icon name="chevron-right" size={13} /></span></div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Pagination */}
                    {total > apps.length ? (
                      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 12, marginTop: 18 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={loadingCatalog}
                          onClick={() => fetchCatalog({ nextOffset: offset + pageSize, append: true })}
                        >
                          {loadingCatalog
                            ? "Loading..."
                            : `Load more (${apps.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")})`}
                        </button>
                      </div>
                    ) : null}
                  </section>
                </div>

                {/* Right-hand filter sidebar */}
                <aside id="integration-filters" className="mkt-sidebar" data-open={mobileFiltersOpen} aria-label="Integration filters">
                  <div className="mkt-filter-group">
                    <span className="mkt-filter-label">Sort by</span>
                    <select
                      value={sort}
                      onChange={(e) => setSort(e.target.value as "recommended" | "actions" | "name")}
                      aria-label="Sort integrations"
                    >
                      <option value="recommended">Popular apps</option>
                      <option value="actions">Most Tools</option>
                      <option value="name">Name (A–Z)</option>
                    </select>
                  </div>

                  <div className="mkt-filter-group">
                    <span className="mkt-filter-label">Status</span>
                    <button
                      type="button"
                      className="mkt-filter-btn"
                      data-active={!connectedOnly}
                      onClick={() => setConnectedOnly(false)}
                    >
                      <span>All applications</span>
                      <span className="mkt-filter-count">{counts.totalApps.toLocaleString("en-US")}</span>
                    </button>
                    <button
                      type="button"
                      className="mkt-filter-btn"
                      data-active={connectedOnly}
                      onClick={() => setConnectedOnly(true)}
                    >
                      <span>Connected only</span>
                      <span className="mkt-filter-count">{connectedSlugSet.size}</span>
                    </button>
                  </div>

                  <div className="mkt-filter-group">
                    <span className="mkt-filter-label">Source</span>
                    <select
                      value={sourceFilter}
                      onChange={(e) => setSourceFilter(e.target.value)}
                      aria-label="Filter by catalog source"
                    >
                      <option value="all">All Sources</option>
                      <option value="native">UNRIFT Official</option>
                      <option value="remote_mcp">Official MCP Registry</option>
                      <option value="apis_guru">OpenAPI Directory</option>
                      <option value="nango_oss">Nango Open Templates</option>
                      <option value="composio">Composio Managed</option>
                      <option value="custom_http">Custom Connectors</option>
                    </select>
                  </div>

                  <div className="mkt-filter-group">
                    <span className="mkt-filter-label">Authentication</span>
                    <select
                      value={authFilter}
                      onChange={(e) => setAuthFilter(e.target.value)}
                      aria-label="Filter by authentication method"
                    >
                      <option value="all">Any Method</option>
                      <option value="oauth2">OAuth 2.0</option>
                      <option value="api_key">API Key</option>
                      <option value="bearer">Bearer Token</option>
                      <option value="service_account">Service Account</option>
                      <option value="composio_managed">Managed OAuth</option>
                      <option value="none">No Auth Required</option>
                    </select>
                  </div>

                  <div className="mkt-filter-group">
                    <span className="mkt-filter-label">Categories</span>
                    <div className="mkt-filter-list">
                      <button
                        type="button"
                        className="mkt-filter-btn"
                        data-active={category === "all"}
                        onClick={() => setCategory("all")}
                      >
                        <span>All Categories</span>
                        <span className="mkt-filter-count">{counts.totalApps.toLocaleString("en-US")}</span>
                      </button>
                      {sortedCategories.map((c) => {
                        const cnt = counts.categoryCounts[c.id] ?? 0;
                        if (cnt === 0 && category !== c.id) return null;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className="mkt-filter-btn"
                            data-active={category === c.id}
                            onClick={() => setCategory(c.id)}
                          >
                            <span>{c.label}</span>
                            <span className="mkt-filter-count">{cnt.toLocaleString("en-US")}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </aside>
              </div>
            </>
          ) : null}

          {/* ── CONNECTED TAB ─────────────────────────────────────────────── */}
          {tab === "connected" ? (
            <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="mkt-section-head">
                <h2 className="mkt-section-title">Connected Accounts ({activeAccounts.length})</h2>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab("discover")}>
                  <Icon name="plus" size={13} />
                  Connect new integration
                </button>
              </div>

              {activeAccounts.length === 0 ? (
                <div
                  style={{
                    padding: "40px 20px",
                    textAlign: "center",
                    borderRadius: "var(--radius-lg)",
                    border: "1px dashed var(--border-strong)",
                    color: "var(--text-muted)",
                  }}
                >
                  <p style={{ margin: "0 0 12px", fontSize: 13.5 }}>
                    No integrations are connected yet. Browse the catalog to authorize an application once for all assistants.
                  </p>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab("discover")}>
                    Browse {counts.totalApps.toLocaleString("en-US")} integrations
                  </button>
                </div>
              ) : (
                <div className="mkt-grid">
                  {activeAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      style={{
                        padding: 16,
                        borderRadius: "var(--radius-lg)",
                        border: "1px solid var(--border)",
                        background: "var(--surface)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 12,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                          <AppLogo slug={acc.appSlug} name={acc.appName} size={36} />
                          <div style={{ minWidth: 0 }}>
                            <div className="mkt-card-title">{acc.appName}</div>
                            <div className="mkt-card-cat">{acc.label}</div>
                          </div>
                        </div>
                        <span
                          className="mkt-status-dot"
                          data-state={acc.status === "connected" ? "connected" : "ready"}
                        >
                          {acc.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {acc.accountIdentifier ? `${acc.accountIdentifier} · ` : ""}
                        Access: {acc.accessMode.replace("_", " ")} · {acc.enabled ? "Shared with AI" : "Paused"}
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={async () => {
                            const found =
                              apps.find((a) => a.slug === acc.appSlug) ??
                              (await fetch(`/api/connect/catalog/${encodeURIComponent(acc.appSlug)}`)
                                .then((r) => (r.ok ? r.json() : null))
                                .then((d: { app?: ConnectCatalogApp } | null) => d?.app ?? null));
                            if (found) setSelectedApp(found);
                          }}
                        >
                          Manage
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleAccountPatch(acc.id, { action: "verify" }, "Connection verified")}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => { if (window.confirm(`Disconnect ${acc.label}? AI assistants will lose access.`)) void handleAccountPatch(acc.id, { action: "revoke" }, "Account disconnected"); }}
                        >
                          Disconnect
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* ── SHARED WITH ASSISTANTS TAB ────────────────────────────────── */}
          {tab === "shared" ? (
            <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="mkt-section-head">
                <h2 className="mkt-section-title">
                  Shared Assistant Permissions ({sharedAccounts.length} active)
                </h2>
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Auto-share new accounts: <strong>{policy.autoShareWithAssistants ? "On" : "Off"}</strong>
                </span>
              </div>

              {activeAccounts.length === 0 ? (
                <div
                  style={{
                    padding: "32px 20px",
                    textAlign: "center",
                    borderRadius: "var(--radius-lg)",
                    border: "1px dashed var(--border-strong)",
                    color: "var(--text-muted)",
                  }}
                >
                  Connect an account first to control which AI assistants and projects can access it.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {activeAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      style={{
                        padding: 14,
                        borderRadius: "var(--radius-lg)",
                        border: "1px solid var(--border)",
                        background: "var(--surface)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 14,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <AppLogo slug={acc.appSlug} name={acc.appName} size={34} />
                        <div>
                          <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                            {acc.appName} — {acc.label}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                            Requests: {acc.requestCount} · Projects:{" "}
                            {acc.allowedProjectIds ? acc.allowedProjectIds.length : "All authorized"}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <select
                          value={acc.accessMode}
                          onChange={(e) =>
                            handleAccountPatch(
                              acc.id,
                              { accessMode: e.target.value as ConnectAccessMode },
                              "Access mode updated",
                            )
                          }
                        >
                          <option value="read_only">Read-only</option>
                          <option value="read_write">Read & Write</option>
                          <option value="full">Full Access</option>
                        </select>
                        <button
                          type="button"
                          className={`btn btn-sm ${acc.enabled ? "btn-secondary" : "btn-primary"}`}
                          onClick={() =>
                            handleAccountPatch(
                              acc.id,
                              { enabled: !acc.enabled },
                              acc.enabled ? "Paused assistant access" : "Enabled assistant access",
                            )
                          }
                        >
                          {acc.enabled ? "Shared" : "Paused"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* ── CUSTOM MCP / API TAB ──────────────────────────────────────── */}
          {tab === "custom" ? (
            <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 20, alignItems: "start" }}>
              <form
                onSubmit={handleCreateCustom}
                style={{
                  padding: 18,
                  borderRadius: "var(--radius-lg)",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Add custom integration Server or API</h2>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <label className="field">
                    <span>Connector name</span>
                    <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Internal CRM" required />
                  </label>
                  <label className="field">
                    <span>Protocol</span>
                    <select value={customKind} onChange={(e) => setCustomKind(e.target.value as ConnectCustomConnector["kind"])}>
                      <option value="remote_mcp">Remote MCP (HTTP / SSE)</option>
                      <option value="rest">REST API / OpenAPI</option>
                      <option value="local_mcp">Local MCP Bridge</option>
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span>Endpoint URL</span>
                  <input
                    type="url"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                    placeholder="https://mcp.example.com/sse"
                    required
                  />
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <label className="field">
                    <span>Category</span>
                    <select value={customCategory} onChange={(e) => setCustomCategory(e.target.value as ConnectCategory)}>
                      {CONNECT_CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Bearer token (optional)</span>
                    <input
                      type="password"
                      value={customToken}
                      onChange={(e) => setCustomToken(e.target.value)}
                      placeholder="Stored encrypted"
                    />
                  </label>
                </div>
                <label className="field">
                  <span>Description</span>
                  <input
                    value={customDescription}
                    onChange={(e) => setCustomDescription(e.target.value)}
                    placeholder="What assistants can do with this server"
                  />
                </label>
                <label className="field">
                  <span>OpenAPI 3.x JSON (optional)</span>
                  <textarea
                    rows={4}
                    value={customSpecJson}
                    onChange={(e) => setCustomSpecJson(e.target.value)}
                    placeholder='{"openapi": "3.0.0", "paths": { ... }}'
                    style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                  />
                </label>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingCustom}>
                    {savingCustom ? "Adding..." : "Register Connector"}
                  </button>
                </div>
              </form>

              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                  Custom Connectors ({customConnectors.length})
                </h2>
                {customConnectors.length === 0 ? (
                  <div
                    style={{
                      padding: 24,
                      borderRadius: "var(--radius-lg)",
                      border: "1px dashed var(--border-strong)",
                      color: "var(--text-muted)",
                      fontSize: 13,
                    }}
                  >
                    No custom connectors added yet. Register any remote MCP endpoint or OpenAPI JSON specification on the left.
                  </div>
                ) : (
                  customConnectors.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        padding: 14,
                        borderRadius: "var(--radius-lg)",
                        border: "1px solid var(--border)",
                        background: "var(--surface)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 12,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600 }}>{c.name}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2, wordBreak: "break-all" }}>
                          {c.kind} · {c.endpointUrl} · {c.actions.length} tools
                        </div>
                      </div>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleDeleteCustom(c.id)}>
                        Remove
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          ) : null}

          {/* ── ACTIVITY TAB ──────────────────────────────────────────────── */}
          {tab === "activity" ? (
            <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="mkt-section-head">
                <h2 className="mkt-section-title">Integration Execution & Webhook Activity</h2>
                {loadingActivity ? <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Loading...</span> : null}
              </div>
              {executions.length === 0 && webhooks.length === 0 ? (
                <div
                  style={{
                    padding: 32,
                    textAlign: "center",
                    borderRadius: "var(--radius-lg)",
                    border: "1px dashed var(--border-strong)",
                    color: "var(--text-muted)",
                    fontSize: 13,
                  }}
                >
                  No integration tool executions or webhooks recorded yet.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {executions.map((ex) => (
                    <div
                      key={ex.id}
                      style={{
                        padding: "10px 14px",
                        borderRadius: "var(--radius-md)",
                        border: "1px solid var(--border)",
                        background: "var(--surface)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          {ex.appSlug} · <code>{ex.actionName}</code>
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {ex.assistantName} · {ex.externalLatencyMs + ex.unriftOverheadMs} ms · {new Date(ex.createdAt).toLocaleString("en-US")}
                          {ex.summary ? ` · ${ex.summary}` : ""}
                        </div>
                      </div>
                      <span
                        className="mkt-status-dot"
                        data-state={ex.status === "ok" ? "connected" : "ready"}
                      >
                        {ex.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}
        </div>
      </div>

      {/* App Detail Drawer */}
      <AppDetailDrawer
        app={selectedApp}
        accounts={accounts}
        providers={providers}
        projects={projects}
        bindings={bindings}
        onClose={closeApp}
        onChanged={reloadWorkspaceState}
      />

      {/* Catalog & Admin Modal */}
      <Dialog
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        title="Catalog Sources, Guardrails & Gateway Diagnostics"
        width={680}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>Catalog Providers</strong>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={refreshingCatalog}
                onClick={handleRefreshCatalog}
              >
                {refreshingCatalog ? "Syncing..." : "Sync All Sources"}
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {providers.map((p) => (
                <div
                  key={p.id}
                  style={{
                    padding: "8px 12px",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <strong>{p.label}</strong>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      Status: {p.status} · {p.catalogAppCount.toLocaleString("en-US")} upstream apps
                      {p.lastError ? ` · ${p.lastError}` : ""}
                    </div>
                  </div>
                  <span className="mkt-status-dot" data-state={p.status === "connected" ? "connected" : "ready"}>
                    {p.configured ? "Active" : "Key needed"}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleSaveProvider}
            style={{
              padding: 12,
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <strong style={{ fontSize: 13 }}>Connect Optional Managed Provider API Key</strong>
            <div style={{ display: "grid", gridTemplateColumns: "140px 1fr auto", gap: 8 }}>
              <select
                value={providerKindInput}
                onChange={(e) => setProviderKindInput(e.target.value as "composio" | "nango")}
              >
                <option value="composio">Composio</option>
                <option value="nango">Nango Cloud</option>
              </select>
              <input
                type="password"
                value={providerKeyInput}
                onChange={(e) => setProviderKeyInput(e.target.value)}
                placeholder="Paste provider API key"
                required
              />
              <button type="submit" className="btn btn-secondary btn-sm" disabled={savingProvider}>
                {savingProvider ? "Saving..." : "Save & Sync"}
              </button>
            </div>
          </form>

          <div
            style={{
              padding: 12,
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 13 }}>Workspace Assistant Guardrails</strong>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={policy.autoShareWithAssistants}
                onChange={(e) => handlePolicyPatch({ autoShareWithAssistants: e.target.checked })}
              />
              Automatically make newly connected accounts discoverable to authorized assistants
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={policy.requireApprovalForDestructive}
                onChange={(e) => handlePolicyPatch({ requireApprovalForDestructive: e.target.checked })}
              />
              Require explicit approval before executing destructive actions
            </label>
          </div>

          <form
            onSubmit={handleRunGatewayTest}
            style={{
              padding: 12,
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 13 }}>Gateway Action Tester</strong>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
              <input
                value={testActionId}
                onChange={(e) => setTestActionId(e.target.value)}
                placeholder="Action ID (e.g. github:list_repos)"
              />
              <button type="submit" className="btn btn-secondary btn-sm" disabled={testingGateway}>
                {testingGateway ? "Running..." : "Execute"}
              </button>
            </div>
            <input
              value={testArgsJson}
              onChange={(e) => setTestArgsJson(e.target.value)}
              placeholder='JSON args e.g. {"owner":"dollan9"}'
              style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
            />
            {testResult ? (
              <pre
                style={{
                  margin: 0,
                  padding: 10,
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-subtle)",
                  fontSize: 11.5,
                  maxHeight: 160,
                  overflow: "auto",
                }}
              >
                {testResult}
              </pre>
            ) : null}
          </form>
        </div>
      </Dialog>
    </>
  );
}
