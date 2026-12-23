"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AppLogo } from "@/components/connect/AppLogo";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type {
  ConnectAccessMode,
  ConnectAuthMethod,
  ConnectCatalogApp,
  ConnectProjectBinding,
  ConnectProviderRecord,
  SafeConnectAccount,
} from "@/lib/connect/types";

const AUTH_LABEL: Record<string, string> = {
  oauth2: "Existing OAuth access token",
  remote_mcp_oauth: "Existing MCP access token",
  api_key: "API Key",
  bearer: "Access token",
  pat: "Personal access token",
  composio_managed: "Managed OAuth",
  nango_managed: "Managed OAuth",
  service_account: "Service Account",
  none: "Open / No Auth",
};

const KEY_LINKS: Record<string, string> = {
  github: "https://github.com/settings/tokens",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  linear: "https://linear.app/settings/api",
  notion: "https://www.notion.so/my-integrations",
  stripe: "https://dashboard.stripe.com/apikeys",
  vercel: "https://vercel.com/account/tokens",
};
const isManaged = (method: ConnectAuthMethod) => method === "composio_managed" || method === "nango_managed";
function managedReady(method: ConnectAuthMethod, providers: ConnectProviderRecord[]) {
  const kind = method === "composio_managed" ? "composio" : method === "nango_managed" ? "nango" : null;
  return !!kind && providers.some(p => p.kind === kind && p.configured && p.enabled);
}
function defaultAuth(app: ConnectCatalogApp, providers: ConnectProviderRecord[]): ConnectAuthMethod {
  return app.authMethods.find(m => managedReady(m, providers)) ??
    app.authMethods.find(m => m === "pat" || m === "api_key") ??
    app.authMethods.find(m => !isManaged(m)) ?? app.authMethods[0] ?? "bearer";
}

const SOURCE_LABEL: Record<string, string> = {
  native: "UNRIFT Official",
  remote_mcp: "Official MCP Registry",
  apis_guru: "OpenAPI Directory",
  nango_oss: "Nango Templates",
  composio: "Composio",
  nango: "Nango Cloud",
  custom_http: "Custom Connector",
  local_mcp: "Local MCP",
};

export interface SimpleProject {
  id: string;
  name: string;
}

export function AppDetailDrawer({
  app,
  accounts,
  providers,
  projects,
  bindings,
  onClose,
  onChanged,
}: {
  app: ConnectCatalogApp | null;
  accounts: SafeConnectAccount[];
  providers: ConnectProviderRecord[];
  projects: SimpleProject[];
  bindings: ConnectProjectBinding[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const drawerRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [detail, setDetail] = useState<ConnectCatalogApp | null>(app);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionSearch, setActionSearch] = useState("");
  const [expandedAction, setExpandedAction] = useState<string | null>(null);

  // Connect form state
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [label, setLabel] = useState("");
  const [accountIdentifier, setAccountIdentifier] = useState("");
  const [authMethod, setAuthMethod] = useState<ConnectAuthMethod>("bearer");
  const [secretValue, setSecretValue] = useState("");
  const [endpointValue, setEndpointValue] = useState("");
  const [accessMode, setAccessMode] = useState<ConnectAccessMode>("read_write");
  const [verifyOnConnect, setVerifyOnConnect] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [bindProjectId, setBindProjectId] = useState("");

  useEffect(() => {
    setDetail(app);
    setActionSearch("");
    setExpandedAction(null);
    setShowConnectForm(false);
    setSecretValue("");
    if (app) {
      setLabel(`${app.name} Account`);
      setAuthMethod(defaultAuth(app, providers));
      setAccountIdentifier("");
      setVerifyOnConnect(true);
      setAccessMode("read_only");
      setEndpointValue(app.remoteMcpUrl ?? app.apiBaseUrl ?? "");
    }
  }, [app, providers]);

  useEffect(() => {
    if (!app) return;
    let cancelled = false;
    setLoadingDetail(true);
    fetch(`/api/connect/catalog/${encodeURIComponent(app.slug)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { app?: ConnectCatalogApp } | null) => {
        if (!cancelled && data?.app) {
          setDetail(data.app);
          if (!endpointValue) {
            setEndpointValue(data.app.remoteMcpUrl ?? data.app.apiBaseUrl ?? "");
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app?.slug]);

  useEffect(() => {
    if (!app) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => drawerRef.current?.querySelector<HTMLElement>("button")?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
      if (e.key !== "Tab" || !drawerRef.current) return;
      const focusable = Array.from(drawerRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary")).filter(el => el.getClientRects().length > 0);
      if (!focusable.length) return;
      if (e.shiftKey && document.activeElement === focusable[0]) { e.preventDefault(); focusable.at(-1)?.focus(); }
      else if (!e.shiftKey && document.activeElement === focusable.at(-1)) { e.preventDefault(); focusable[0]?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
      previousFocus.current?.focus();
    };
  }, [app, onClose, submitting]);

  const appAccounts = useMemo(
    () => (detail ? accounts.filter((a) => a.appSlug === detail.slug && a.status !== "revoked") : []),
    [accounts, detail],
  );

  const filteredActions = useMemo(() => {
    const list = detail?.actions ?? [];
    const q = actionSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.title.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q),
    );
  }, [detail?.actions, actionSearch]);

  if (!detail) return null;

  const sources = detail.sources?.length ? detail.sources : [detail.providerKind];
  const verifiedAccounts = appAccounts.filter(a => a.status === "connected");
  const managed = isManaged(authMethod);
  const needsSecret = !managed && authMethod !== "none";
  const methodUnavailable = managed && !managedReady(authMethod, providers);
  const credentialLink = KEY_LINKS[detail.slug] ?? detail.docsUrl;
  const endpointNeeded = !detail.apiBaseUrl && !detail.remoteMcpUrl && !managed;

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || methodUnavailable) return;
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        appSlug: detail.slug,
        providerKind: detail.providerKind,
        label: label.trim() || `${detail.name} Account`,
        accountIdentifier: accountIdentifier.trim(),
        authMethod,
        accessMode,
        verify: verifyOnConnect,
      };
      if (authMethod === "composio_managed" || authMethod === "nango_managed") {
        payload.startOAuth = true;
      } else if (authMethod === "api_key") {
        payload.apiKey = secretValue.trim();
      } else if (secretValue.trim()) {
        payload.accessToken = secretValue.trim();
      }
      if (!managed && endpointValue.trim()) {
        payload.endpointUrl = endpointValue.trim();
      }

      const res = await fetch("/api/connect/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        error?: string;
        redirectUrl?: string;
        verification?: { ok: boolean; detail: string } | null;
        account?: SafeConnectAccount;
      };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to connect integration");
      }
      if (json.redirectUrl) {
        window.location.assign(json.redirectUrl);
        return;
      }
      toast({
        title: json.verification?.ok ? `${detail.name} connected` : `${detail.name} account saved`,
        message: json.verification ? json.verification.detail : "Credentials saved. Verify the account before relying on its connection.",
        kind: json.verification?.ok ? "success" : "info",
      });
      setShowConnectForm(false);
      setSecretValue("");
      await onChanged();
    } catch (err) {
      toast({
        title: "Connection failed",
        message: err instanceof Error ? err.message : "Could not connect account",
        kind: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAccountAction(accountId: string, body: Record<string, unknown>, successTitle: string) {
    setBusyAccountId(accountId);
    try {
      const res = await fetch(`/api/connect/accounts/${encodeURIComponent(accountId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { error?: string; verification?: { ok: boolean; detail: string } };
      if (!res.ok) throw new Error(json.error ?? "Update failed");
      toast({
        title: successTitle,
        message: json.verification?.detail,
        kind: json.verification && !json.verification.ok ? "error" : "success",
      });
      await onChanged();
    } catch (err) {
      toast({
        title: "Action failed",
        message: err instanceof Error ? err.message : "Request failed",
        kind: "error",
      });
    } finally {
      setBusyAccountId(null);
    }
  }

  async function handleBindProject(accountId: string) {
    if (!bindProjectId || !detail) return;
    setBusyAccountId(accountId);
    try {
      const res = await fetch("/api/connect/bindings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: bindProjectId,
          accountId,
          resourceType: "integration",
          resourceLabel: detail.name,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to bind project");
      toast({ title: "Linked to project", kind: "success" });
      setBindProjectId("");
      await onChanged();
    } catch (err) {
      toast({
        title: "Project link failed",
        message: err instanceof Error ? err.message : "Request failed",
        kind: "error",
      });
    } finally {
      setBusyAccountId(null);
    }
  }

  return (
    <div
      className="mkt-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${detail.name} details`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="mkt-drawer" ref={drawerRef}>
        <div className="mkt-drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
            <AppLogo slug={detail.slug} name={detail.name} logoUrl={detail.logoUrl} size={48} />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650, color: "var(--text)" }}>{detail.name}</h2>
                {verifiedAccounts.length > 0 ? (
                  <span className="mkt-status-dot" data-state="connected">
                    Connected ({verifiedAccounts.length})
                  </span>
                ) : null}
              </div>
              <div style={{ marginTop: 5, fontSize: 13, color: "var(--text-muted)" }}>{verifiedAccounts.length ? "Ready for your workspace" : "Connect an account"}</div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {!showConnectForm ? <button type="button" className="btn btn-primary" onClick={() => setShowConnectForm(true)}>
              <Icon name="plug" size={14} /> {appAccounts.length > 0 ? "Add account" : "Connect"}
            </button> : null}
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Close" onClick={onClose}>
              <Icon name="close" size={15} />
            </button>
          </div>
        </div>

        <div className="mkt-drawer-body">
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--text-secondary)" }}>
            {detail.description || `${detail.name} integration for workspace and AI assistant workflows.`}
          </p>

          {showConnectForm ? (
            <form onSubmit={handleConnect} className="mkt-connect-form">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <strong style={{ fontSize: 16 }}>Connect {detail.name}</strong>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowConnectForm(false)} disabled={submitting}>Cancel</button>
              </div>
              {methodUnavailable ? (
                <div className="ws-banner">Managed sign-in needs its provider backend configured in Integration Settings. Choose another supported method below if available.</div>
              ) : managed ? (
                <p style={{ color: "var(--text-secondary)" }}>Continue to the provider's secure authorization page. The account will be marked connected only after verification.</p>
              ) : needsSecret ? (
                <div className="field">
                  <label htmlFor="integration-credential" className="field-label">{AUTH_LABEL[authMethod] ?? "Credential"}</label>
                  <input id="integration-credential" type="password" autoComplete="off" value={secretValue} onChange={(e) => setSecretValue(e.target.value)} placeholder="Enter your credential" required />
                  {credentialLink ? <small><a style={{ color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 5 }} href={credentialLink} target="_blank" rel="noreferrer">Get a credential <Icon name="external" size={11} /></a></small> : null}
                </div>
              ) : (
                <p style={{ color: "var(--text-secondary)" }}>This integration does not require an account credential.</p>
              )}
              {endpointNeeded ? <label className="field"><span>Service address</span><input type="url" required value={endpointValue} onChange={(e) => setEndpointValue(e.target.value)} placeholder="https://…" /></label> : null}
              <details className="mkt-advanced">
                <summary>Connection options</summary>
                {detail.requiresCustomOAuthNote ? <p className="field-hint">{detail.requiresCustomOAuthNote}</p> : null}
                <div className="form-grid" style={{ display: "grid", gap: 12 }}>
                  <label className="field"><span>Account name</span><input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
                  <label className="field"><span>Connection method</span><select value={authMethod} onChange={(e) => { setAuthMethod(e.target.value as ConnectAuthMethod); setSecretValue(""); }}>
                    {detail.authMethods.map(m => <option key={m} value={m}>{AUTH_LABEL[m] ?? m}{isManaged(m) && !managedReady(m, providers) ? " (setup required)" : ""}</option>)}
                  </select></label>
                  {!managed && !endpointNeeded ? <label className="field"><span>Endpoint URL</span><input type="url" value={endpointValue} onChange={(e) => setEndpointValue(e.target.value)} /></label> : null}
                  <label className="field"><span>Account handle / email (optional)</span><input value={accountIdentifier} onChange={(e) => setAccountIdentifier(e.target.value)} /></label>
                  {!managed ? <label className="field"><span>Assistant access</span><select value={accessMode} onChange={(e) => setAccessMode(e.target.value as ConnectAccessMode)}><option value="read_only">Read-only</option><option value="read_write">Read & Write</option><option value="all_assistants">All authorized assistants</option></select></label> : <p style={{ fontSize: 12, color: "var(--text-muted)" }}>Review assistant access after authorization in account management.</p>}
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={verifyOnConnect} onChange={(e) => setVerifyOnConnect(e.target.checked)} /> Verify after saving</label>
                </div>
              </details>
              <button type="submit" className="btn btn-primary" disabled={submitting || methodUnavailable}>
                {submitting ? "Connecting…" : managed ? "Continue to authorization" : "Connect account"}
              </button>
            </form>
          ) : !appAccounts.length ? (
            <div className="ws-card"><h3 className="ws-card-title">Bring {detail.name} into your workspace</h3><p style={{ color: "var(--text-muted)", marginTop: 8 }}>Connect an account to grant access to your authorized AI assistants. You can manage or disconnect it at any time.</p></div>
          ) : null}

          {appAccounts.length > 0 ? (
            <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "var(--text-secondary)" }}>
                Connected accounts
              </h3>
              {appAccounts.map((acc) => {
                const accBindings = bindings.filter((b) => b.accountId === acc.id);
                const busy = busyAccountId === acc.id;
                return (
                  <div
                    key={acc.id}
                    style={{
                      padding: 12,
                      borderRadius: "var(--radius-md)",
                      border: "1px solid var(--border)",
                      background: "var(--bg-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <div>
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                          {acc.label}
                          {acc.accountIdentifier ? (
                            <span style={{ fontWeight: 400, color: "var(--text-muted)", marginLeft: 6 }}>
                              {acc.accountIdentifier}
                            </span>
                          ) : null}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                          Status: <strong>{acc.status}</strong>
                          {acc.lastVerifiedAt ? ` · Verified ${new Date(acc.lastVerifiedAt).toLocaleDateString()}` : ""}
                          {acc.lastError ? ` · ${acc.lastError}` : ""}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => handleAccountAction(acc.id, { action: "verify" }, "Connection verified")}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={busy}
                          onClick={() =>
                            handleAccountAction(
                              acc.id,
                              { enabled: !acc.enabled },
                              acc.enabled ? "Paused for assistants" : "Shared with assistants",
                            )
                          }
                        >
                          {acc.enabled ? "Pause sharing" : "Resume sharing"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={busy}
                          onClick={() => { if (window.confirm(`Disconnect ${acc.label}? AI assistants will lose access.`)) void handleAccountAction(acc.id, { action: "revoke" }, "Account disconnected"); }}
                        >
                          Disconnect
                        </button>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                      <span style={{ color: "var(--text-muted)" }}>Access:</span>
                      <select
                        value={acc.accessMode}
                        disabled={busy}
                        onChange={(e) => { const mode = e.target.value; if (mode === "read_only" || window.confirm(`Change assistant access for ${acc.label}?`)) void handleAccountAction(acc.id, { accessMode: mode }, "Access policy updated"); }}
                        style={{ fontSize: 12, padding: "3px 8px" }}
                      >
                        <option value="read_only">Read-only</option>
                        <option value="read_write">Read & Write</option>
                        <option value="all_assistants">All authorized assistants</option>
                        {!(["read_only","read_write","all_assistants"] as string[]).includes(acc.accessMode) ? <option value={acc.accessMode}>{acc.accessMode.replaceAll("_"," ")}</option> : null}
                      </select>

                      {projects.length > 0 ? (
                        <>
                          <select
                            value={bindProjectId}
                            onChange={(e) => setBindProjectId(e.target.value)}
                            style={{ fontSize: 12, padding: "3px 8px" }}
                          >
                            <option value="">Link to project...</option>
                            {projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          {bindProjectId ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => handleBindProject(acc.id)}
                            >
                              Link
                            </button>
                          ) : null}
                        </>
                      ) : null}
                    </div>

                    {accBindings.length > 0 ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {accBindings.map((b) => {
                          const proj = projects.find((p) => p.id === b.projectId);
                          return (
                            <span
                              key={b.id}
                              style={{
                                fontSize: 11.5,
                                padding: "2px 8px",
                                borderRadius: 999,
                                background: "var(--surface-2)",
                                border: "1px solid var(--border)",
                              }}
                            >
                              Project: {proj?.name ?? b.projectId}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </section>
          ) : null}

          <details className="mkt-advanced"><summary>Advanced · capabilities and documentation</summary>
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{sources.map(s => SOURCE_LABEL[s] ?? s).join(" · ")} {detail.docsUrl ? <a href={detail.docsUrl} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}> · Documentation</a> : null}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", overflowWrap: "anywhere" }}>{detail.apiBaseUrl || detail.remoteMcpUrl || ""}</div>
          <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "var(--text-secondary)" }}>
                Available tools {detail.actions.length > 0 ? `(${detail.actions.length})` : ""}
              </h3>
              {loadingDetail ? (
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Inspecting capabilities...</span>
              ) : null}
            </div>

            {detail.actions.length > 5 ? (
              <input
                type="search"
                value={actionSearch}
                onChange={(e) => setActionSearch(e.target.value)}
                placeholder={`Filter ${detail.actions.length} tools...`}
                style={{
                  width: "100%",
                  height: 34,
                  padding: "0 10px",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  color: "var(--text)",
                  fontSize: 12.5,
                }}
              />
            ) : null}

            {filteredActions.length === 0 ? (
              <div
                style={{
                  padding: 14,
                  borderRadius: "var(--radius-md)",
                  border: "1px dashed var(--border-strong)",
                  fontSize: 12.5,
                  color: "var(--text-muted)",
                  lineHeight: 1.5,
                }}
              >
                {loadingDetail
                  ? "Discovering live endpoint capabilities..."
                  : detail.remoteMcpUrl
                    ? "Connect this Remote MCP integration to negotiate and execute live server tools on-demand."
                    : "Tool definitions load dynamically on-demand once authorized or when an OpenAPI specification is available."}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {filteredActions.map((act) => {
                  const open = expandedAction === act.name;
                  return (
                    <div key={act.name} className="mkt-tool-row">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>{act.title}</span>
                            {act.access === "destructive" ? (
                              <span
                                style={{
                                  fontSize: 10.5,
                                  padding: "1px 6px",
                                  borderRadius: 999,
                                  background: "var(--warning-soft)",
                                  color: "var(--warning)",
                                }}
                              >
                                Destructive
                              </span>
                            ) : null}
                          </div>
                          <div style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                            {act.name}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setExpandedAction(open ? null : act.name)}
                        >
                          {open ? "Hide schema" : "Schema"}
                        </button>
                      </div>
                      {act.description ? (
                        <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                          {act.description}
                        </p>
                      ) : null}
                      {open ? (
                        <pre
                          style={{
                            margin: "10px 0 0",
                            padding: 10,
                            borderRadius: "var(--radius-sm)",
                            background: "var(--surface)",
                            border: "1px solid var(--border)",
                            fontSize: 11.5,
                            overflowX: "auto",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {JSON.stringify(act.inputSchema, null, 2)}
                        </pre>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section></details>
        </div>
      </aside>
    </div>
  );
}
