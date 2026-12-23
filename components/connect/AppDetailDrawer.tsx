"use client";

import { useEffect, useMemo, useState } from "react";
import { AppLogo } from "@/components/connect/AppLogo";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type {
  ConnectAccessMode,
  ConnectAuthMethod,
  ConnectCatalogApp,
  ConnectProjectBinding,
  SafeConnectAccount,
} from "@/lib/connect/types";

const AUTH_LABEL: Record<string, string> = {
  oauth2: "OAuth 2.0",
  api_key: "API Key",
  bearer: "Bearer Token",
  pat: "Personal Access Token",
  composio_managed: "Managed OAuth",
  nango_managed: "Managed OAuth",
  service_account: "Service Account",
  none: "Open / No Auth",
};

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
  projects,
  bindings,
  onClose,
  onChanged,
}: {
  app: ConnectCatalogApp | null;
  accounts: SafeConnectAccount[];
  projects: SimpleProject[];
  bindings: ConnectProjectBinding[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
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
      setAuthMethod(app.authMethods[0] ?? "bearer");
      setEndpointValue(app.remoteMcpUrl ?? app.apiBaseUrl ?? "");
    }
  }, [app]);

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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [app, onClose]);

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
  const toolCount = Math.max(detail.actionCount, detail.actions.length);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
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
      if (endpointValue.trim()) {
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
      };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to connect integration");
      }
      if (json.redirectUrl) {
        window.location.assign(json.redirectUrl);
        return;
      }
      toast({
        title: `${detail.name} connected`,
        message: json.verification ? json.verification.detail : "Credentials encrypted and ready for AI assistants.",
        kind: json.verification && !json.verification.ok ? "info" : "success",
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
      <aside className="mkt-drawer">
        <div className="mkt-drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
            <AppLogo slug={detail.slug} name={detail.name} logoUrl={detail.logoUrl} size={48} />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650, color: "var(--text)" }}>{detail.name}</h2>
                {appAccounts.length > 0 ? (
                  <span className="mkt-status-dot" data-state="connected">
                    Connected ({appAccounts.length})
                  </span>
                ) : null}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap", fontSize: 12, color: "var(--text-muted)" }}>
                <span>{sources.map((s) => SOURCE_LABEL[s] ?? s).join(" · ")}</span>
                {toolCount > 0 ? <span>· {toolCount} tools</span> : null}
                {detail.docsUrl ? (
                  <a
                    href={detail.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--accent)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 3 }}
                  >
                    Docs <Icon name="external" size={11} />
                  </a>
                ) : null}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowConnectForm((v) => !v)}
            >
              <Icon name="plug" size={13} />
              {appAccounts.length > 0 ? "Add account" : "Connect"}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Close" onClick={onClose}>
              <Icon name="close" size={15} />
            </button>
          </div>
        </div>

        <div className="mkt-drawer-body">
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--text-secondary)" }}>
            {detail.description || `${detail.name} integration for workspace and AI assistant workflows.`}
          </p>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {detail.authMethods.map((m) => (
              <span
                key={m}
                style={{
                  fontSize: 11.5,
                  padding: "3px 9px",
                  borderRadius: 999,
                  background: "var(--surface-2)",
                  border: "1px solid var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                {AUTH_LABEL[m] ?? m}
              </span>
            ))}
            {detail.remoteMcpUrl ? (
              <span
                style={{
                  fontSize: 11.5,
                  padding: "3px 9px",
                  borderRadius: 999,
                  background: "var(--accent-soft)",
                  border: "1px solid var(--accent-line)",
                  color: "var(--accent)",
                }}
              >
                Remote MCP
              </span>
            ) : null}
          </div>

          {showConnectForm ? (
            <form
              onSubmit={handleConnect}
              style={{
                padding: 16,
                borderRadius: "var(--radius-lg)",
                border: "1px solid var(--border-strong)",
                background: "var(--surface-raised)",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13.5 }}>Connect {detail.name}</strong>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowConnectForm(false)}>
                  Cancel
                </button>
              </div>

              <div className="form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label className="field">
                  <span>Account label</span>
                  <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={`${detail.name} Account`} required />
                </label>
                <label className="field">
                  <span>Authentication method</span>
                  <select value={authMethod} onChange={(e) => setAuthMethod(e.target.value as ConnectAuthMethod)}>
                    {detail.authMethods.map((m) => (
                      <option key={m} value={m}>
                        {AUTH_LABEL[m] ?? m}
                      </option>
                    ))}
                    {!detail.authMethods.includes("bearer") ? <option value="bearer">Bearer Token</option> : null}
                    {!detail.authMethods.includes("api_key") ? <option value="api_key">API Key</option> : null}
                  </select>
                </label>
              </div>

              {authMethod !== "composio_managed" && authMethod !== "nango_managed" && authMethod !== "none" ? (
                <label className="field">
                  <span>{authMethod === "api_key" ? "API key" : "Access / Personal token"}</span>
                  <input
                    type="password"
                    value={secretValue}
                    onChange={(e) => setSecretValue(e.target.value)}
                    placeholder="Paste credential securely"
                    required={authMethod === "api_key" || authMethod === "bearer"}
                  />
                </label>
              ) : null}

              {(detail.remoteMcpUrl || detail.apiBaseUrl) ? (
                <label className="field">
                  <span>Endpoint URL</span>
                  <input
                    type="url"
                    value={endpointValue}
                    onChange={(e) => setEndpointValue(e.target.value)}
                    placeholder="https://..."
                  />
                </label>
              ) : null}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label className="field">
                  <span>Account handle / email (optional)</span>
                  <input
                    value={accountIdentifier}
                    onChange={(e) => setAccountIdentifier(e.target.value)}
                    placeholder="org or user@domain.com"
                  />
                </label>
                <label className="field">
                  <span>Assistant permission</span>
                  <select value={accessMode} onChange={(e) => setAccessMode(e.target.value as ConnectAccessMode)}>
                    <option value="read_only">Read-only</option>
                    <option value="read_write">Read & Write</option>
                    <option value="full">Full Access</option>
                  </select>
                </label>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-secondary)" }}>
                <input
                  type="checkbox"
                  checked={verifyOnConnect}
                  onChange={(e) => setVerifyOnConnect(e.target.checked)}
                />
                Verify connection immediately after saving
              </label>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                  {submitting ? "Connecting..." : authMethod === "composio_managed" || authMethod === "nango_managed" ? "Authorize via OAuth" : "Save & Connect"}
                </button>
              </div>
            </form>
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
                          onClick={() => handleAccountAction(acc.id, { action: "revoke" }, "Account disconnected")}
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
                        onChange={(e) =>
                          handleAccountAction(acc.id, { accessMode: e.target.value }, "Access policy updated")
                        }
                        style={{ fontSize: 12, padding: "3px 8px" }}
                      >
                        <option value="read_only">Read-only</option>
                        <option value="read_write">Read & Write</option>
                        <option value="full">Full Access</option>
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
          </section>
        </div>
      </aside>
    </div>
  );
}
