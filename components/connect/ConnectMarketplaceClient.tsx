"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GatewayTesterClient } from "@/components/workspace/GatewayTesterClient";
import { CONNECT_CATEGORIES } from "@/lib/connect/catalog-native";
import type {
  ConnectAccessMode,
  ConnectAuthMethod,
  ConnectCatalogApp,
  ConnectCustomConnector,
  ConnectExecutionRecord,
  ConnectProjectBinding,
  ConnectProviderRecord,
  ConnectWebhookEventRecord,
  ConnectWorkspacePolicy,
  SafeConnectAccount,
} from "@/lib/connect/types";
import type { GatewayCapability } from "@/lib/workspace/gateway";

type TabId = "discover" | "connected" | "custom" | "providers" | "activity" | "policy" | "gateway";

interface ProjectSummary {
  id: string;
  name: string;
}

const MAINTENANCE_LABELS: Record<string, string> = {
  official_provider: "Official UNRIFT",
  official_remote_mcp: "Official Remote MCP",
  third_party_official_api: "Official API",
  community: "Community",
  custom: "Custom",
  experimental: "Experimental",
};

const STATUS_BADGE: Record<string, string> = {
  connected: "badge-success",
  connecting: "badge-warning",
  degraded: "badge-warning",
  rate_limited: "badge-warning",
  expired: "badge-danger",
  revoked: "badge-danger",
  disabled: "badge-neutral",
  unconfigured: "badge-neutral",
};

export function ConnectMarketplaceClient({
  initialCatalog,
  initialCounts,
  initialAccounts,
  initialProviders,
  initialPolicy,
  initialCustom,
  initialBindings,
  projects,
  capabilities,
}: {
  initialCatalog: ConnectCatalogApp[];
  initialCounts: { totalApps: number; totalActions: number; managedAuthApps: number };
  initialAccounts: SafeConnectAccount[];
  initialProviders: ConnectProviderRecord[];
  initialPolicy: ConnectWorkspacePolicy;
  initialCustom: ConnectCustomConnector[];
  initialBindings: ConnectProjectBinding[];
  projects: ProjectSummary[];
  capabilities: GatewayCapability[];
}) {
  const [tab, setTab] = useState<TabId>("discover");
  const [catalog, setCatalog] = useState<ConnectCatalogApp[]>(initialCatalog);
  const [counts, setCounts] = useState(initialCounts);
  const [accounts, setAccounts] = useState<SafeConnectAccount[]>(initialAccounts);
  const [providers, setProviders] = useState<ConnectProviderRecord[]>(initialProviders);
  const [policy, setPolicy] = useState<ConnectWorkspacePolicy>(initialPolicy);
  const [customConnectors, setCustomConnectors] = useState<ConnectCustomConnector[]>(initialCustom);
  const [bindings, setBindings] = useState<ConnectProjectBinding[]>(initialBindings);
  const [executions, setExecutions] = useState<ConnectExecutionRecord[]>([]);
  const [webhooks, setWebhooks] = useState<ConnectWebhookEventRecord[]>([]);

  // Search & Filters
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [maintenanceFilter, setMaintenanceFilter] = useState("all");
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Connect Modal State
  const [connectingApp, setConnectingApp] = useState<ConnectCatalogApp | null>(null);
  const [connLabel, setConnLabel] = useState("");
  const [connIdentifier, setConnIdentifier] = useState("");
  const [connAuthMethod, setConnAuthMethod] = useState<ConnectAuthMethod>("bearer");
  const [connToken, setConnToken] = useState("");
  const [connEndpoint, setConnEndpoint] = useState("");
  const [connVerify, setConnVerify] = useState(true);
  const [connAccessMode, setConnAccessMode] = useState<ConnectAccessMode>("all_assistants");

  // Custom Connector Form State
  const [custName, setCustName] = useState("");
  const [custKind, setCustKind] = useState<ConnectCustomConnector["kind"]>("remote_mcp");
  const [custEndpoint, setCustEndpoint] = useState("");
  const [custToken, setCustToken] = useState("");
  const [custDesc, setCustDesc] = useState("");
  const [custOpenApiText, setCustOpenApiText] = useState("");

  // Provider Backend Form State
  const [composioKey, setComposioKey] = useState("");
  const [nangoKey, setNangoKey] = useState("");
  const [nangoHost, setNangoHost] = useState("https://api.nango.dev");

  // Project Binding Form
  const [bindAccountId, setBindAccountId] = useState("");
  const [bindProjectId, setBindProjectId] = useState(projects[0]?.id ?? "");
  const [bindResourceType, setBindResourceType] = useState("repository");
  const [bindResourceLabel, setBindResourceLabel] = useState("");
  const [bindResourceUrl, setBindResourceUrl] = useState("");

  const flash = useCallback((kind: "ok" | "err", text: string) => {
    setNotice({ kind, text });
  }, []);

  const refreshAll = useCallback(async () => {
    const [catRes, accRes, prvRes, polRes, custRes, bindRes] = await Promise.all([
      fetch("/api/connect/catalog?limit=120", { cache: "no-store" }),
      fetch("/api/connect/accounts", { cache: "no-store" }),
      fetch("/api/connect/providers", { cache: "no-store" }),
      fetch("/api/connect/policy", { cache: "no-store" }),
      fetch("/api/connect/custom", { cache: "no-store" }),
      fetch("/api/connect/bindings", { cache: "no-store" }),
    ]);
    if (catRes.ok) {
      const j = (await catRes.json()) as { apps: ConnectCatalogApp[]; counts: typeof counts };
      setCatalog(j.apps);
      setCounts(j.counts);
    }
    if (accRes.ok) setAccounts(((await accRes.json()) as { accounts: SafeConnectAccount[] }).accounts);
    if (prvRes.ok) setProviders(((await prvRes.json()) as { providers: ConnectProviderRecord[] }).providers);
    if (polRes.ok) setPolicy(((await polRes.json()) as { policy: ConnectWorkspacePolicy }).policy);
    if (custRes.ok) setCustomConnectors(((await custRes.json()) as { connectors: ConnectCustomConnector[] }).connectors);
    if (bindRes.ok) setBindings(((await bindRes.json()) as { bindings: ConnectProjectBinding[] }).bindings);
  }, []);

  const loadActivity = useCallback(async () => {
    const res = await fetch("/api/connect/activity?limit=60", { cache: "no-store" });
    if (res.ok) {
      const j = (await res.json()) as { executions: ConnectExecutionRecord[]; webhooks: ConnectWebhookEventRecord[] };
      setExecutions(j.executions);
      setWebhooks(j.webhooks);
    }
  }, []);

  useEffect(() => {
    if (tab === "activity") void loadActivity();
  }, [tab, loadActivity]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((app) => {
      if (category !== "all" && app.category !== category && !app.categories.includes(category as never)) return false;
      if (maintenanceFilter !== "all" && app.maintenanceClass !== maintenanceFilter) return false;
      if (q) {
        const hay = `${app.slug} ${app.name} ${app.description} ${app.categories.join(" ")}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [catalog, query, category, maintenanceFilter]);

  const activeAccountCount = useMemo(
    () => accounts.filter((a) => a.status === "connected" && a.enabled).length,
    [accounts],
  );

  function openConnectModal(app: ConnectCatalogApp) {
    setConnectingApp(app);
    setConnLabel(`${app.name} Account`);
    setConnIdentifier("");
    setConnAuthMethod(app.managedAuthAvailable ? "composio_managed" : app.authMethods[0] ?? "bearer");
    setConnToken("");
    setConnEndpoint(app.remoteMcpUrl || app.apiBaseUrl || "");
    setConnVerify(app.providerKind !== "local_mcp");
    setConnAccessMode(policy.autoShareWithAssistants ? "all_assistants" : "selected_assistants");
  }

  async function submitConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!connectingApp) return;
    setBusy("connect");
    try {
      const res = await fetch("/api/connect/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appSlug: connectingApp.slug,
          providerKind: connAuthMethod === "composio_managed" ? "composio" : connAuthMethod === "nango_managed" ? "nango" : connectingApp.providerKind,
          label: connLabel,
          accountIdentifier: connIdentifier,
          authMethod: connAuthMethod,
          accessToken: connToken || undefined,
          apiKey: connToken || undefined,
          endpointUrl: connEndpoint || undefined,
          accessMode: connAccessMode,
          verify: connVerify,
          startOAuth: connAuthMethod === "composio_managed" || connAuthMethod === "nango_managed",
        }),
      });
      const data = (await res.json()) as {
        account?: SafeConnectAccount;
        redirectUrl?: string;
        verification?: { ok: boolean; detail: string } | null;
        error?: string;
      };
      if (!res.ok) {
        flash("err", data.error || "Failed to connect account");
        return;
      }
      if (data.redirectUrl) {
        window.location.assign(data.redirectUrl);
        return;
      }
      setConnectingApp(null);
      await refreshAll();
      if (data.verification) {
        flash(data.verification.ok ? "ok" : "err", `${connectingApp.name}: ${data.verification.detail}`);
      } else {
        flash("ok", `Connected ${connectingApp.name} (${connLabel}) — now discoverable by authorized UNRIFT assistants.`);
      }
    } finally {
      setBusy(null);
    }
  }

  async function runAccountAction(accountId: string, body: Record<string, unknown>, okMsg: string) {
    setBusy(accountId);
    try {
      const res = await fetch(`/api/connect/accounts/${encodeURIComponent(accountId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { verification?: { ok: boolean; detail: string }; error?: string };
      if (!res.ok) {
        flash("err", data.error || "Account update failed");
        return;
      }
      await refreshAll();
      if (data.verification) {
        flash(data.verification.ok ? "ok" : "err", data.verification.detail);
      } else {
        flash("ok", okMsg);
      }
    } finally {
      setBusy(null);
    }
  }

  async function deleteAccount(accountId: string) {
    setBusy(accountId);
    try {
      const res = await fetch(`/api/connect/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" });
      if (!res.ok) {
        flash("err", "Failed to remove connected account");
        return;
      }
      await refreshAll();
      flash("ok", "Account disconnected and encrypted credentials purged.");
    } finally {
      setBusy(null);
    }
  }

  async function submitCustomConnector(e: React.FormEvent) {
    e.preventDefault();
    setBusy("custom");
    try {
      let openapiSpec: Record<string, unknown> | undefined;
      if (custKind === "openapi" && custOpenApiText.trim()) {
        try {
          openapiSpec = JSON.parse(custOpenApiText) as Record<string, unknown>;
        } catch {
          flash("err", "OpenAPI specification must be valid JSON");
          return;
        }
      }
      const res = await fetch("/api/connect/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: custName,
          kind: custKind,
          endpointUrl: custEndpoint,
          description: custDesc,
          bearerToken: custToken || undefined,
          openapiSpec,
        }),
      });
      const data = (await res.json()) as { connector?: ConnectCustomConnector; error?: string };
      if (!res.ok) {
        flash("err", data.error || "Failed to create custom connector");
        return;
      }
      setCustName("");
      setCustEndpoint("");
      setCustToken("");
      setCustDesc("");
      setCustOpenApiText("");
      await refreshAll();
      flash(
        "ok",
        `Registered custom connector "${data.connector?.name}" with ${data.connector?.actions.length ?? 0} discovered action(s).`,
      );
    } finally {
      setBusy(null);
    }
  }

  async function configureProvider(kind: "composio" | "nango", apiKey: string, baseUrl?: string) {
    setBusy(`prv_${kind}`);
    try {
      const res = await fetch("/api/connect/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, apiKey, baseUrl, syncCatalog: true }),
      });
      const data = (await res.json()) as { provider?: ConnectProviderRecord; error?: string };
      if (!res.ok) {
        flash("err", data.error || `Failed to configure ${kind}`);
        return;
      }
      if (kind === "composio") setComposioKey("");
      if (kind === "nango") setNangoKey("");
      await refreshAll();
      flash("ok", `${kind} configured and catalog synced (${data.provider?.catalogAppCount ?? 0} apps discovered).`);
    } finally {
      setBusy(null);
    }
  }

  async function syncProvider(kind: "composio" | "nango") {
    setBusy(`sync_${kind}`);
    try {
      const res = await fetch("/api/connect/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, action: "sync" }),
      });
      const data = (await res.json()) as { synced?: { syncedApps: number; totalUpstream: number }; error?: string };
      if (!res.ok) {
        flash("err", data.error || `Failed to sync ${kind}`);
        return;
      }
      await refreshAll();
      flash("ok", `Synced ${data.synced?.syncedApps ?? 0} apps from ${kind} (${data.synced?.totalUpstream ?? 0} upstream).`);
    } finally {
      setBusy(null);
    }
  }

  async function savePolicy(patch: Partial<ConnectWorkspacePolicy>) {
    setBusy("policy");
    try {
      const res = await fetch("/api/connect/policy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { policy?: ConnectWorkspacePolicy; error?: string };
      if (!res.ok || !data.policy) {
        flash("err", data.error || "Failed to update policy");
        return;
      }
      setPolicy(data.policy);
      flash("ok", "Workspace UNRIFT Connect access policy updated.");
    } finally {
      setBusy(null);
    }
  }

  async function addBinding(e: React.FormEvent) {
    e.preventDefault();
    if (!bindAccountId || !bindProjectId) return;
    setBusy("bind");
    try {
      const res = await fetch("/api/connect/bindings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: bindAccountId,
          projectId: bindProjectId,
          resourceType: bindResourceType,
          resourceLabel: bindResourceLabel,
          resourceUrl: bindResourceUrl || null,
        }),
      });
      if (!res.ok) {
        flash("err", "Failed to bind account to project");
        return;
      }
      setBindResourceLabel("");
      setBindResourceUrl("");
      await refreshAll();
      flash("ok", "External account bound to project — assistants will auto-discover it via project bootstrap.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Top KPI Summary Strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <div className="panel" style={{ padding: 14 }}>
          <div className="hint" style={{ fontSize: 11.5 }}>Discoverable Apps</div>
          <div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{counts.totalApps}</div>
          <div className="hint" style={{ fontSize: 11 }}>{counts.totalActions} actions indexed</div>
        </div>
        <div className="panel" style={{ padding: 14 }}>
          <div className="hint" style={{ fontSize: 11.5 }}>Connected Accounts</div>
          <div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{activeAccountCount}</div>
          <div className="hint" style={{ fontSize: 11 }}>{accounts.length} total configured</div>
        </div>
        <div className="panel" style={{ padding: 14 }}>
          <div className="hint" style={{ fontSize: 11.5 }}>Assistant Auto-Sharing</div>
          <div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>
            {policy.autoShareWithAssistants ? "Enabled" : "Manual"}
          </div>
          <div className="hint" style={{ fontSize: 11 }}>
            {policy.autoShareWithAssistants ? "Connect once → all authorized AIs" : "Per-assistant allowlist"}
          </div>
        </div>
        <div className="panel" style={{ padding: 14 }}>
          <div className="hint" style={{ fontSize: 11.5 }}>Gateway &amp; MCP Ops</div>
          <div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{capabilities.length}</div>
          <div className="hint" style={{ fontSize: 11 }}>Schema-on-demand Code Mode</div>
        </div>
      </div>

      {notice ? (
        <div className={`ws-banner ${notice.kind === "err" ? "ws-banner-danger" : ""}`} role="status">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <span>{notice.text}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {/* Navigation Tabs */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, borderBottom: "1px solid var(--border-subtle, #27272a)", paddingBottom: 10 }}>
        {([
          ["discover", `Discover (${counts.totalApps})`],
          ["connected", `Connected (${accounts.length})`],
          ["custom", `Custom Builder (${customConnectors.length})`],
          ["providers", `Providers (${providers.filter((p) => p.configured).length}/${providers.length})`],
          ["activity", "Activity & Webhooks"],
          ["policy", "Access Policy"],
          ["gateway", `Gateway Tester (${capabilities.length})`],
        ] as Array<[TabId, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`btn btn-sm ${tab === id ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: DISCOVER MARKETPLACE */}
      {tab === "discover" ? (
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <input
              type="search"
              className="input"
              placeholder="Search apps, APIs, or actions (e.g. GitHub, Linear, Gmail, Stripe, Remote MCP)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ flex: "1 1 280px" }}
            />
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} style={{ width: 200 }}>
              {CONNECT_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <select className="input" value={maintenanceFilter} onChange={(e) => setMaintenanceFilter(e.target.value)} style={{ width: 190 }}>
              <option value="all">All provenance</option>
              <option value="official_remote_mcp">Official Remote MCP</option>
              <option value="third_party_official_api">Official API</option>
              <option value="official_provider">Official UNRIFT</option>
              <option value="custom">Custom</option>
            </select>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: 12 }}>
            {filteredCatalog.map((app) => {
              const appAccounts = accounts.filter((a) => a.appSlug === app.slug && a.status === "connected");
              return (
                <div key={app.slug} className="panel" style={{ padding: 16, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12 }}>
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                      <div>
                        <strong style={{ fontSize: 15 }}>{app.name}</strong>
                        <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>
                          {MAINTENANCE_LABELS[app.maintenanceClass] ?? app.maintenanceClass} · {app.actionCount || app.actions.length} action(s)
                        </div>
                      </div>
                      {appAccounts.length > 0 ? (
                        <span className="badge badge-success">{appAccounts.length} connected</span>
                      ) : app.managedAuthAvailable ? (
                        <span className="badge">Managed OAuth</span>
                      ) : null}
                    </div>
                    <p className="hint" style={{ fontSize: 12.5, marginTop: 8, lineHeight: 1.45 }}>
                      {app.description}
                    </p>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span className="mono hint" style={{ fontSize: 11 }}>{app.category.replace(/_/g, " ")}</span>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => openConnectModal(app)}>
                      {appAccounts.length > 0 ? "Add Account" : "Connect"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {filteredCatalog.length === 0 ? (
            <div className="panel" style={{ padding: 24, textAlign: "center" }}>
              <p className="hint">No matching integrations in the current catalog. Connect Composio or Nango in Providers for 2,000+ upstream apps, or register any API/MCP in Custom Builder.</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: CONNECTED ACCOUNTS & PROJECT BINDINGS */}
      {tab === "connected" ? (
        <div style={{ display: "grid", gap: 16 }}>
          {accounts.length === 0 ? (
            <div className="panel" style={{ padding: 24 }}>
              <strong>No external applications connected yet.</strong>
              <p className="hint" style={{ marginTop: 6 }}>
                Connect an app once from the Discover tab. Authorized AI assistants will discover and use it automatically without copying API keys.
              </p>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {accounts.map((acct) => (
                <div key={acct.id} className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <strong>{acct.appName}</strong>
                        <span className="hint">· {acct.label}</span>
                        {acct.isDefault ? <span className="badge">Default</span> : null}
                        <span className={`badge ${STATUS_BADGE[acct.status] ?? ""}`}>{acct.status}</span>
                      </div>
                      <div className="hint mono" style={{ fontSize: 11.5, marginTop: 4 }}>
                        {acct.id} · provider={acct.providerKind} · auth={acct.authMethod} · requests={acct.requestCount} · errors={acct.errorCount}
                        {acct.accountIdentifier ? ` · ${acct.accountIdentifier}` : ""}
                      </div>
                      {acct.lastError ? (
                        <div style={{ color: "var(--danger, #f87171)", fontSize: 12, marginTop: 4 }}>
                          Last error: {acct.lastError}
                        </div>
                      ) : null}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                      <select
                        className="input"
                        style={{ width: 155, fontSize: 12 }}
                        value={acct.accessMode}
                        onChange={(e) => void runAccountAction(acct.id, { accessMode: e.target.value }, `Updated access mode for ${acct.label}`)}
                      >
                        <option value="all_assistants">All assistants</option>
                        <option value="read_only">Read-only</option>
                        <option value="read_write">Read &amp; write</option>
                        <option value="selected_projects">Selected projects</option>
                        <option value="disabled">Paused</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy === acct.id}
                        onClick={() => void runAccountAction(acct.id, { action: "verify" }, "Connection verified")}
                      >
                        Test
                      </button>
                      {!acct.isDefault ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy === acct.id}
                          onClick={() => void runAccountAction(acct.id, { isDefault: true }, `${acct.label} set as default`)}
                        >
                          Set Default
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy === acct.id}
                        onClick={() => void runAccountAction(acct.id, { action: "revoke" }, `Revoked ${acct.label}`)}
                      >
                        Revoke
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy === acct.id}
                        onClick={() => void deleteAccount(acct.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Project Resource Bindings */}
          <div className="panel" style={{ padding: 16, display: "grid", gap: 12 }}>
            <div>
              <strong>Project Integration Bindings</strong>
              <p className="hint" style={{ fontSize: 12, marginTop: 4 }}>
                Associate connected accounts and specific repositories, folders, or channels with a UNRIFT project so assistants discover them automatically during bootstrap.
              </p>
            </div>
            {projects.length > 0 && accounts.length > 0 ? (
              <form onSubmit={(e) => void addBinding(e)} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <select className="input" value={bindProjectId} onChange={(e) => setBindProjectId(e.target.value)} style={{ minWidth: 160 }}>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select className="input" value={bindAccountId} onChange={(e) => setBindAccountId(e.target.value)} style={{ minWidth: 180 }}>
                  <option value="">Select connected account…</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.appName} ({a.label})</option>)}
                </select>
                <select className="input" value={bindResourceType} onChange={(e) => setBindResourceType(e.target.value)} style={{ width: 140 }}>
                  <option value="repository">Repository</option>
                  <option value="folder">Storage folder</option>
                  <option value="channel">Channel</option>
                  <option value="deployment">Deployment</option>
                  <option value="database">Database</option>
                  <option value="calendar">Calendar</option>
                </select>
                <input className="input" placeholder="Resource label (e.g. dollan9/unrift)" value={bindResourceLabel} onChange={(e) => setBindResourceLabel(e.target.value)} style={{ flex: "1 1 180px" }} />
                <input className="input" placeholder="URL (optional)" value={bindResourceUrl} onChange={(e) => setBindResourceUrl(e.target.value)} style={{ flex: "1 1 180px" }} />
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy === "bind" || !bindAccountId}>Bind</button>
              </form>
            ) : (
              <p className="hint" style={{ fontSize: 12 }}>Create a project and connect an external account to add project bindings.</p>
            )}
            {bindings.length > 0 ? (
              <div style={{ display: "grid", gap: 6 }}>
                {bindings.map((b) => (
                  <div key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, padding: "6px 0", borderTop: "1px solid var(--border-subtle, #27272a)" }}>
                    <span>
                      <strong>{b.appSlug}</strong> · {b.resourceType}: {b.resourceLabel}
                      <span className="hint mono"> (project {b.projectId})</span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        await fetch(`/api/connect/bindings?id=${encodeURIComponent(b.id)}`, { method: "DELETE" });
                        await refreshAll();
                      }}
                    >
                      Unbind
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 3: CUSTOM INTEGRATION BUILDER */}
      {tab === "custom" ? (
        <div style={{ display: "grid", gap: 16 }}>
          <form onSubmit={(e) => void submitCustomConnector(e)} className="panel" style={{ padding: 16, display: "grid", gap: 12 }}>
            <div>
              <strong>Custom Integration Builder</strong>
              <p className="hint" style={{ fontSize: 12, marginTop: 4 }}>
                Register any Streamable HTTP Remote MCP server (auto-discovers tools), OpenAPI 3.x JSON specification, REST/GraphQL API, or Webhook. Protected by strict HTTPS + SSRF validation.
              </p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <input className="input" required placeholder="Connector name (e.g. Internal Billing API)" value={custName} onChange={(e) => setCustName(e.target.value)} />
              <select className="input" value={custKind} onChange={(e) => setCustKind(e.target.value as ConnectCustomConnector["kind"])}>
                <option value="remote_mcp">Remote MCP (Streamable HTTP)</option>
                <option value="openapi">OpenAPI 3.x Spec (JSON)</option>
                <option value="rest">Custom REST API</option>
                <option value="graphql">GraphQL API</option>
                <option value="webhook">Incoming Webhook</option>
                <option value="local_mcp">Local Desktop MCP</option>
              </select>
              <input className="input" required placeholder="https://api.example.com/mcp" value={custEndpoint} onChange={(e) => setCustEndpoint(e.target.value)} />
              <input className="input" type="password" placeholder="Optional Bearer token for discovery" value={custToken} onChange={(e) => setCustToken(e.target.value)} />
            </div>
            <input className="input" placeholder="Short description" value={custDesc} onChange={(e) => setCustDesc(e.target.value)} />
            {custKind === "openapi" ? (
              <textarea
                className="input mono"
                rows={6}
                placeholder='Paste OpenAPI 3.x JSON spec here (e.g. {"openapi":"3.0.3","info":{"title":"..."},"servers":[{"url":"https://..."}],"paths":{...}})'
                value={custOpenApiText}
                onChange={(e) => setCustOpenApiText(e.target.value)}
              />
            ) : null}
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy === "custom"}>
                {busy === "custom" ? "Validating & Discovering…" : "Register Custom Connector"}
              </button>
            </div>
          </form>

          {customConnectors.length > 0 ? (
            <div style={{ display: "grid", gap: 10 }}>
              {customConnectors.map((c) => (
                <div key={c.id} className="panel" style={{ padding: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <div>
                    <strong>{c.name}</strong> <span className="badge">{c.kind}</span>
                    <div className="hint mono" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {c.endpointUrl} · {c.actions.length} action(s) · v{c.version}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      await fetch(`/api/connect/custom?id=${encodeURIComponent(c.id)}`, { method: "DELETE" });
                      await refreshAll();
                    }}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4: PROVIDER BACKENDS */}
      {tab === "providers" ? (
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
            {providers.map((p) => (
              <div key={p.id} className="panel" style={{ padding: 16, display: "grid", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>{p.label}</strong>
                  <span className={`badge ${STATUS_BADGE[p.status] ?? ""}`}>{p.status}</span>
                </div>
                <div className="hint mono" style={{ fontSize: 11.5 }}>
                  kind={p.kind} · apps={p.catalogAppCount} · actions={p.catalogActionCount}
                </div>
                {p.lastError ? <div style={{ color: "var(--danger, #f87171)", fontSize: 12 }}>{p.lastError}</div> : null}
                {(p.kind === "composio" || p.kind === "nango") && p.configured ? (
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy === `sync_${p.kind}`}
                      onClick={() => void syncProvider(p.kind as "composio" | "nango")}
                    >
                      {busy === `sync_${p.kind}` ? "Syncing…" : "Sync Live Catalog"}
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="panel" style={{ padding: 16, display: "grid", gap: 12 }}>
            <strong>Connect Composio (Free Hobby Tier: $0/mo, 100k calls/mo, 2,000+ Managed OAuth Toolkits)</strong>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" type="password" placeholder="Paste Composio API Key (stored AES-256-GCM encrypted)" value={composioKey} onChange={(e) => setComposioKey(e.target.value)} style={{ flex: "1 1 280px" }} />
              <button type="button" className="btn btn-primary btn-sm" disabled={!composioKey.trim() || busy === "prv_composio"} onClick={() => void configureProvider("composio", composioKey)}>
                Save &amp; Sync Composio
              </button>
            </div>
          </div>

          <div className="panel" style={{ padding: 16, display: "grid", gap: 12 }}>
            <strong>Connect Nango (Cloud or Self-Hosted · 1,800+ APIs)</strong>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" placeholder="Nango Host URL" value={nangoHost} onChange={(e) => setNangoHost(e.target.value)} style={{ flex: "1 1 200px" }} />
              <input className="input" type="password" placeholder="Paste Nango Secret Key (stored AES-256-GCM encrypted)" value={nangoKey} onChange={(e) => setNangoKey(e.target.value)} style={{ flex: "1 1 240px" }} />
              <button type="button" className="btn btn-primary btn-sm" disabled={!nangoKey.trim() || busy === "prv_nango"} onClick={() => void configureProvider("nango", nangoKey, nangoHost)}>
                Save &amp; Sync Nango
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 5: ACTIVITY & WEBHOOKS */}
      {tab === "activity" ? (
        <div style={{ display: "grid", gap: 16 }}>
          <div className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Recent Tool Executions ({executions.length})</strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadActivity()}>Refresh</button>
            </div>
            {executions.length === 0 ? (
              <p className="hint" style={{ fontSize: 12.5 }}>No external tool executions recorded yet.</p>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {executions.map((ex) => (
                  <div key={ex.id} style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: 12, padding: "6px 0", borderTop: "1px solid var(--border-subtle, #27272a)" }}>
                    <span>
                      <strong>{ex.appSlug}.{ex.actionName}</strong> · <span className="hint">{ex.assistantName}</span>
                    </span>
                    <span className="mono hint">
                      {ex.status} · unrift={ex.unriftOverheadMs}ms · ext={ex.externalLatencyMs}ms
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
            <strong>Incoming Webhook Events ({webhooks.length})</strong>
            <p className="hint mono" style={{ fontSize: 11.5 }}>
              Endpoint pattern: POST /api/connect/webhooks/&lt;app-slug&gt; (HMAC-SHA256 verified + delivery-ID deduplicated)
            </p>
            {webhooks.length === 0 ? (
              <p className="hint" style={{ fontSize: 12.5 }}>No incoming webhook events received yet.</p>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {webhooks.map((w) => (
                  <div key={w.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 0", borderTop: "1px solid var(--border-subtle, #27272a)" }}>
                    <span><strong>{w.connectorSlug}</strong> · {w.eventType} ({w.deliveryId})</span>
                    <span className="mono hint">{w.verified ? "HMAC verified" : "unsigned"} · {w.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 6: WORKSPACE ACCESS POLICY */}
      {tab === "policy" ? (
        <div className="panel" style={{ padding: 18, display: "grid", gap: 14, maxWidth: 680 }}>
          <strong>Workspace Integration Access Policy</strong>
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer" }}>
            <div>
              <div style={{ fontWeight: 500 }}>Automatically make connected applications available to all authorized UNRIFT assistants</div>
              <div className="hint" style={{ fontSize: 12 }}>
                Connect an app once — Codex, Claude, Antigravity, ChatGPT, and autonomous agents inherit permitted access automatically without re-authenticating.
              </div>
            </div>
            <input
              type="checkbox"
              checked={policy.autoShareWithAssistants}
              onChange={(e) => void savePolicy({ autoShareWithAssistants: e.target.checked })}
            />
          </label>

          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer" }}>
            <div>
              <div style={{ fontWeight: 500 }}>Require explicit confirmation for destructive actions</div>
              <div className="hint" style={{ fontSize: 12 }}>
                Blocks irreversible delete/remove/purge actions unless explicitly confirmed.
              </div>
            </div>
            <input
              type="checkbox"
              checked={policy.requireApprovalForDestructive}
              onChange={(e) => void savePolicy({ requireApprovalForDestructive: e.target.checked })}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label className="hint" style={{ fontSize: 12 }}>Max executions / minute</label>
              <input
                type="number"
                className="input"
                value={policy.maxExecutionsPerMinute}
                onChange={(e) => setPolicy({ ...policy, maxExecutionsPerMinute: Number(e.target.value) })}
                onBlur={() => void savePolicy({ maxExecutionsPerMinute: policy.maxExecutionsPerMinute })}
              />
            </div>
            <div>
              <label className="hint" style={{ fontSize: 12 }}>Monthly execution budget</label>
              <input
                type="number"
                className="input"
                value={policy.monthlyExecutionBudget}
                onChange={(e) => setPolicy({ ...policy, monthlyExecutionBudget: Number(e.target.value) })}
                onBlur={() => void savePolicy({ monthlyExecutionBudget: policy.monthlyExecutionBudget })}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 7: GATEWAY TESTER (PRESERVED) */}
      {tab === "gateway" ? <GatewayTesterClient capabilities={capabilities} /> : null}

      {/* CONNECT ACCOUNT MODAL */}
      {connectingApp ? (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.65)",
            display: "grid",
            placeItems: "center",
            zIndex: 60,
            padding: 16,
          }}
        >
          <form onSubmit={(e) => void submitConnect(e)} className="panel" style={{ width: "100%", maxWidth: 480, padding: 20, display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 16 }}>Connect {connectingApp.name}</strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConnectingApp(null)}>Close</button>
            </div>
            {connectingApp.requiresCustomOAuthNote ? (
              <p className="hint" style={{ fontSize: 12 }}>{connectingApp.requiresCustomOAuthNote}</p>
            ) : null}

            <div style={{ display: "grid", gap: 4 }}>
              <label className="hint" style={{ fontSize: 12 }}>Account label (supports multiple accounts, e.g. Personal vs Work)</label>
              <input className="input" required value={connLabel} onChange={(e) => setConnLabel(e.target.value)} />
            </div>

            <div style={{ display: "grid", gap: 4 }}>
              <label className="hint" style={{ fontSize: 12 }}>Account identifier (optional email / username for display)</label>
              <input className="input" placeholder="e.g. dollan9 or work@company.com" value={connIdentifier} onChange={(e) => setConnIdentifier(e.target.value)} />
            </div>

            <div style={{ display: "grid", gap: 4 }}>
              <label className="hint" style={{ fontSize: 12 }}>Authentication method</label>
              <select className="input" value={connAuthMethod} onChange={(e) => setConnAuthMethod(e.target.value as ConnectAuthMethod)}>
                {connectingApp.authMethods.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            {connAuthMethod !== "composio_managed" && connAuthMethod !== "nango_managed" && connAuthMethod !== "none" ? (
              <div style={{ display: "grid", gap: 4 }}>
                <label className="hint" style={{ fontSize: 12 }}>API Key / Personal Access Token / Bearer Token (encrypted AES-256-GCM)</label>
                <input className="input" type="password" required placeholder="Paste secret credential…" value={connToken} onChange={(e) => setConnToken(e.target.value)} />
              </div>
            ) : null}

            {connectingApp.remoteMcpUrl || connectingApp.providerKind === "remote_mcp" || connectingApp.providerKind === "custom_http" ? (
              <div style={{ display: "grid", gap: 4 }}>
                <label className="hint" style={{ fontSize: 12 }}>Endpoint URL</label>
                <input className="input mono" value={connEndpoint} onChange={(e) => setConnEndpoint(e.target.value)} />
              </div>
            ) : null}

            <div style={{ display: "grid", gap: 4 }}>
              <label className="hint" style={{ fontSize: 12 }}>AI Assistant Access</label>
              <select className="input" value={connAccessMode} onChange={(e) => setConnAccessMode(e.target.value as ConnectAccessMode)}>
                <option value="all_assistants">All authorized workspace assistants</option>
                <option value="read_only">Read-only for AI assistants</option>
                <option value="selected_projects">Selected projects only</option>
                <option value="disabled">Owner only (paused for AI)</option>
              </select>
            </div>

            {connAuthMethod !== "composio_managed" && connAuthMethod !== "nango_managed" ? (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <input type="checkbox" checked={connVerify} onChange={(e) => setConnVerify(e.target.checked)} />
                Verify live connection immediately before marking Connected
              </label>
            ) : null}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConnectingApp(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy === "connect"}>
                {busy === "connect" ? "Connecting…" : connAuthMethod.includes("managed") ? "Continue to OAuth" : "Connect Account"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
