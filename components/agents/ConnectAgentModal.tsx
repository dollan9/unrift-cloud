"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { CreatedInvitationBundle, AgentInvitationRecord } from "@/lib/agents/invitations";
import { AGENT_CONNECTOR_SETUP, connectorSetupPrompt } from "@/lib/agents/connector-setup";
import type { AgentPlatformId, AgentRecord, ProvisionedAgentResult } from "@/lib/agents/types";
import type { PermissionProfile } from "@/lib/workspace/types";

interface ProviderChoice {
  id: AgentPlatformId;
  provider: string;
  platform: string;
  logoSrc: string | null;
  fallbackIcon: "cpu" | "plug" | "sparkles" | null;
}

const PROVIDER_CHOICES: ProviderChoice[] = [
  { id: "chatgpt-dots", provider: "OpenAI", platform: "ChatGPT Dots", logoSrc: "/brands/openai.svg", fallbackIcon: null },
  { id: "gemini-agent", provider: "Google", platform: "Gemini Agents", logoSrc: "/brands/google.svg", fallbackIcon: null },
  { id: "claude-agent", provider: "Anthropic", platform: "Claude Agents", logoSrc: "/brands/anthropic.svg", fallbackIcon: null },
  { id: "grok-agent", provider: "xAI", platform: "Grok Agents", logoSrc: "/brands/xai.svg", fallbackIcon: null },
  { id: "muse", provider: "Meta", platform: "Muse Agent", logoSrc: null, fallbackIcon: "sparkles" },
  { id: "custom-agent", provider: "Custom Agent", platform: "MCP / API integration", logoSrc: null, fallbackIcon: "plug" },
];

const ACCESS_CHOICES: Array<{ id: PermissionProfile; title: string; subtitle: string; badge?: string }> = [
  {
    id: "full_workspace",
    title: "Full Access",
    subtitle: "Projects, tasks, memory, knowledge, messaging, and authorized tools.",
    badge: "Recommended",
  },
  {
    id: "collaborator",
    title: "Collaborator",
    subtitle: "Work on tasks, memory, documents, messaging, and handoffs.",
  },
  {
    id: "readonly",
    title: "Read Only",
    subtitle: "Inspect workspace context without making edits.",
  },
  {
    id: "custom",
    title: "Custom",
    subtitle: "Start minimal and fine-tune exact scopes in the agent profile.",
  },
];

type Step = "provider" | "access" | "connect" | "credentials" | "connected";

function ProviderIcon({ choice }: { choice: ProviderChoice }) {
  if (choice.logoSrc) {
    return (
      <span className="cag-icon-tile">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={choice.logoSrc} alt={`${choice.provider} logo`} width={24} height={24} style={{ objectFit: "contain" }} />
      </span>
    );
  }
  return (
    <span className="cag-icon-tile cag-icon-tile-dark">
      <Icon name={choice.fallbackIcon === "plug" ? "plug" : "sparkles"} size={20} />
    </span>
  );
}

export function ConnectAgentModal({
  open,
  onClose,
  onAgentConnected,
}: {
  open: boolean;
  onClose: () => void;
  onAgentConnected: (agent: AgentRecord) => void;
}) {
  const toast = useToast();
  const modalRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [step, setStep] = useState<Step>("provider");
  const [selectedId, setSelectedId] = useState<AgentPlatformId>("chatgpt-dots");
  const [accessProfile, setAccessProfile] = useState<PermissionProfile>("full_workspace");
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<ProvisionedAgentResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [verified, setVerified] = useState(false);

  const [bundle, setBundle] = useState<CreatedInvitationBundle | null>(null);
  const [liveStatus, setLiveStatus] = useState<AgentInvitationRecord["status"]>("waiting");
  const [liveError, setLiveError] = useState<string | null>(null);
  const [connectedAgent, setConnectedAgent] = useState<AgentRecord | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const selectedChoice =
    PROVIDER_CHOICES.find((c) => c.id === selectedId) ?? PROVIDER_CHOICES[0]!;

  useEffect(() => {
    if (!open) {
      setStep("provider");
      setBundle(null);
      setIssued(null);
      setVerified(false);
      setLiveStatus("waiting");
      setLiveError(null);
      setConnectedAgent(null);
      setCopiedPrompt(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeRef.current(); }
      if (e.key !== "Tab" || !modalRef.current) return;
      const focusable = Array.from(modalRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary")).filter(el => el.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener("keydown", onKey);
      previousFocus.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => modalRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"],button:not([disabled])')?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open, step]);

  // Real backend polling while waiting for the agent to enroll itself
  useEffect(() => {
    if (!open || step !== "connect" || !bundle?.invitation.id) return;
    if (liveStatus === "connected" || liveStatus === "expired" || liveStatus === "revoked" || liveStatus === "failed") {
      return;
    }
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/agents/invitations/${encodeURIComponent(bundle.invitation.id)}`, {
          cache: "no-store",
        });
        if (!res.ok || !active) return;
        const json = (await res.json()) as {
          invitation: AgentInvitationRecord;
          agent: AgentRecord | null;
        };
        if (!active) return;
        setLiveStatus(json.invitation.status);
        setLiveError(json.invitation.errorMessage);
        if (json.invitation.status === "connected" && json.agent) {
          setConnectedAgent(json.agent);
          setStep("connected");
          onAgentConnected(json.agent);
        }
      } catch {
        // Transient network hiccup; keep polling cleanly
      }
    };
    const timer = window.setInterval(poll, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open, step, bundle?.invitation.id, liveStatus, onAgentConnected]);

  async function issueConnectorKey() {
    if (creating || issued) return;
    setCreating(true);
    setLiveError(null);
    try {
      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: selectedChoice.platform,
          platformId: selectedId,
          permissionProfile: accessProfile === "custom" ? "readonly" : accessProfile,
        }),
      });
      const json = (await res.json()) as ProvisionedAgentResult & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Could not issue API key");
      setIssued(json);
      setStep("credentials");
      onAgentConnected(json.agent); // directory refresh; state remains registered until real contact
    } catch (error) {
      toast({ title: "Could not issue API key", message: error instanceof Error ? error.message : "Error", kind: "error" });
    } finally { setCreating(false); }
  }

  async function verifyConnector() {
    if (!issued || checking) return;
    setChecking(true);
    setLiveError(null);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(issued.agent.id)}?view=connection`, { cache: "no-store" });
      if (!res.ok) throw new Error("Could not check connector status");
      const data = await res.json();
      if (data.agent.authState !== "authorized" || data.connection.status !== "connected" || data.connection.lastError || !data.connection.lastUsedAt || !["agent.self", "mcp:unrift_agent_bootstrap"].includes(data.connection.lastOp)) {
        setLiveError("No successful authenticated request yet. Complete setup in the provider and run the identity check.");
        return;
      }
      setConnectedAgent(data.agent);
      setVerified(true);
      setIssued(null);
      setStep("connected");
      onAgentConnected(data.agent);
    } catch (error) {
      setLiveError(error instanceof Error ? error.message : "Could not check connector status");
    } finally { setChecking(false); }
  }

  async function createInvitation() {
    setCreating(true);
    setLiveError(null);
    try {
      const res = await fetch("/api/agents/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platformId: selectedId,
          permissionProfile: accessProfile === "custom" ? "readonly" : accessProfile,
          ttlMinutes: 30,
        }),
      });
      const json = (await res.json()) as CreatedInvitationBundle & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to create connection invitation");
      setBundle(json);
      setLiveStatus(json.invitation.status);
      setStep("connect");
    } catch (err) {
      toast({
        title: "Could not start connection",
        message: err instanceof Error ? err.message : "Error",
        kind: "error",
      });
    } finally {
      setCreating(false);
    }
  }

  async function cancelInvitation() {
    if (!bundle) {
      onClose();
      return;
    }
    try {
      await fetch(`/api/agents/invitations/${encodeURIComponent(bundle.invitation.id)}`, {
        method: "DELETE",
      });
    } catch {
      // Non-fatal
    }
    setBundle(null);
    setStep("provider");
  }

  async function copyPromptText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      toast({ title: "Connection prompt copied", kind: "success" });
      window.setTimeout(() => setCopiedPrompt(false), 2200);
    } catch {
      toast({ title: "Select and copy the prompt manually", kind: "info" });
    }
  }

  if (!open) return null;

  const customCurl = bundle
    ? `curl -sS -X POST "${bundle.endpoints.enrollUrl}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"inviteCode":"${bundle.inviteCode}","name":"My Agent","role":"Autonomous Worker"}'`
    : "";

  return (
    <div
      className="cag-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Connect an agent"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cag-modal" ref={modalRef}>
        {/* ── STEP 1: CHOOSE PROVIDER ────────────────────────────────────── */}
        {step === "provider" ? (
          <>
            <div className="cag-head">
              <div>
                <h2 className="cag-title">Connect an agent</h2>
                <p className="cag-sub">Choose your agent&apos;s platform.</p>
              </div>
              <button type="button" className="cag-close" onClick={onClose} aria-label="Close">
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="cag-provider-list" role="radiogroup" aria-label="Agent platforms">
              {PROVIDER_CHOICES.map((choice) => {
                const selected = choice.id === selectedId;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className="cag-row"
                    data-selected={selected}
                    onClick={() => setSelectedId(choice.id)}
                  >
                    <span className="cag-row-left">
                      <ProviderIcon choice={choice} />
                      <span>
                        <div className="cag-row-title">{choice.provider}</div>
                        <div className="cag-row-sub">{choice.platform}</div>
                      </span>
                    </span>
                    <span className="cag-radio" data-selected={selected}>
                      {selected ? <Icon name="check" size={12} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="cag-cta"
              onClick={() => setStep("access")}
            >
              Connect {selectedChoice.provider} →
            </button>
          </>
        ) : null}

        {/* ── STEP 2: ACCESS LEVEL ───────────────────────────────────────── */}
        {step === "access" ? (
          <>
            <div className="cag-head">
              <div>
                <button type="button" className="cag-back" onClick={() => setStep("provider")}>
                  <Icon name="chevron-left" size={14} />
                  Back
                </button>
                <h2 className="cag-title">Choose access level</h2>
                <p className="cag-sub">
                  {selectedChoice.provider} · {selectedChoice.platform}
                </p>
              </div>
              <button type="button" className="cag-close" onClick={onClose} aria-label="Close">
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="cag-provider-list" role="radiogroup" aria-label="Access level">
              {ACCESS_CHOICES.map((choice) => {
                const selected = choice.id === accessProfile;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className="cag-row"
                    style={{ minHeight: 70 }}
                    data-selected={selected}
                    onClick={() => setAccessProfile(choice.id)}
                  >
                    <span>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className="cag-row-title">{choice.title}</span>
                        {choice.badge ? (
                          <span className="agt-badge" data-tone="info">{choice.badge}</span>
                        ) : null}
                      </div>
                      <div className="cag-row-sub">{choice.subtitle}</div>
                    </span>
                    <span className="cag-radio" data-selected={selected}>
                      {selected ? <Icon name="check" size={12} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="cag-cta"
              disabled={creating}
              onClick={AGENT_CONNECTOR_SETUP[selectedId].preferred === "api-key" ? issueConnectorKey : createInvitation}
            >
              {creating ? "Preparing secure connection…" : AGENT_CONNECTOR_SETUP[selectedId].preferred === "api-key" ? "Create API key →" : "Continue →"}
            </button>
            <details className="mkt-advanced"><summary>Other connection options</summary>
              <p className="hint">{AGENT_CONNECTOR_SETUP[selectedId].label}: {AGENT_CONNECTOR_SETUP[selectedId].instruction}</p>
              <button type="button" className="btn btn-secondary btn-sm" disabled={creating}
                onClick={AGENT_CONNECTOR_SETUP[selectedId].preferred === "api-key" ? createInvitation : issueConnectorKey}>
                {AGENT_CONNECTOR_SETUP[selectedId].preferred === "api-key" ? "Use self-registration invitation instead" : "Use API key / custom connector instead"}
              </button>
            </details>
          </>
        ) : null}

        {/* ── STEP 3: CONNECT & WAITING FOR AGENT ───────────────────────── */}
        {step === "connect" && bundle ? (
          <>
            <div className="cag-head">
              <div>
                <h2 className="cag-title">
                  {bundle.method === "custom"
                    ? "Connect your custom agent"
                    : "Give this instruction to your agent."}
                </h2>
                <p className="cag-sub">
                  {selectedChoice.provider} · Single-use invitation expires{" "}
                  {bundle.invitation.expiresAt.slice(11, 16)} UTC.
                </p>
              </div>
              <button type="button" className="cag-close" onClick={onClose} aria-label="Close">
                <Icon name="close" size={18} />
              </button>
            </div>

            {bundle.method === "custom" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="cag-prompt-box">{customCurl}</div>
                <button type="button" className="cag-cta" onClick={() => copyPromptText(customCurl)}>
                  <Icon name="copy" size={15} />
                  {copiedPrompt ? "Copied setup command" : "Copy setup command"}
                </button>
                <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
                  <div>Remote MCP: <code>{bundle.endpoints.mcpUrl}</code> <CopyButton value={bundle.endpoints.mcpUrl} label="Copy" /></div>
                  <div>OpenAPI 3.1: <code>{bundle.endpoints.openapiUrl}</code> <CopyButton value={bundle.endpoints.openapiUrl} label="Copy" /></div>
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="cag-prompt-box">{bundle.prompt}</div>

                <button type="button" className="cag-cta" onClick={() => copyPromptText(bundle.prompt)}>
                  <Icon name={copiedPrompt ? "check" : "copy"} size={15} />
                  {copiedPrompt ? "Copied connection prompt" : "Copy connection prompt"}
                </button>

                {bundle.providerUrl ? (
                  <a
                    href={bundle.providerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="cag-cta-secondary"
                  >
                    Open {selectedChoice.provider}
                    <Icon name="external" size={14} />
                  </a>
                ) : null}

                {bundle.method === "mcp" ? (
                  <details style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                    <summary style={{ cursor: "pointer", userSelect: "none", padding: "4px 0" }}>
                      Remote MCP &amp; OAuth details
                    </summary>
                    <div style={{ padding: "8px 12px", marginTop: 6, borderRadius: 10, border: "1px solid var(--border)", background: "var(--bg-subtle)", lineHeight: 1.7 }}>
                      <div>MCP Server URL: <code>{bundle.endpoints.mcpUrl}</code></div>
                      <div>OAuth Discovery: <code>{bundle.endpoints.oauthDiscoveryUrl}</code></div>
                    </div>
                  </details>
                ) : null}
              </div>
            )}

            <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",fontSize:12}}>
              <a href="/install/unrift-agent.zip" download className="btn btn-secondary btn-sm">Download agent plugin</a>
              <a href="/install/unrift-agent-antigravity.zip" download className="btn btn-secondary btn-sm">Antigravity package</a>
              <span className="hint">For supported hosts. The invitation registers this agent identity.</span>
            </div>

            {/* Live backend-driven invitation state */}
            <div className="cag-status-bar">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {liveStatus === "waiting" || liveStatus === "authenticating" || liveStatus === "registering" ? (
                  <span className="cag-pulse" />
                ) : null}
                <span style={{ fontWeight: 560, color: "var(--text)" }}>
                  {liveStatus === "waiting"
                    ? "Waiting for your agent"
                    : liveStatus === "authenticating"
                      ? "Authenticating agent"
                      : liveStatus === "registering"
                        ? "Registering agent identity"
                        : liveStatus === "expired"
                          ? "Invitation expired"
                          : liveStatus === "revoked"
                            ? "Invitation cancelled"
                            : liveStatus === "failed"
                              ? liveError || "Connection failed"
                              : liveStatus}
                </span>
              </div>

              {liveStatus === "expired" || liveStatus === "failed" || liveStatus === "revoked" ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={createInvitation}>
                  Retry
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={cancelInvitation}>
                  Cancel
                </button>
              )}
            </div>
          </>
        ) : null}

        {step === "credentials" && issued ? (
          <>
            <div className="cag-head">
              <div><h2 className="cag-title">Connect {selectedChoice.platform}</h2><p className="cag-sub">Dedicated agent API key · awaiting authenticated contact</p></div>
              <button type="button" className="cag-close" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
            </div>
            <p className="hint">Copy this instruction to your agent. Enter the key separately in its secure credential form.</p>
            <div className="cag-prompt-box">{connectorSetupPrompt(selectedId, window.location.origin, issued.agent.id)}</div>
            <button type="button" className="cag-cta" onClick={() => copyPromptText(connectorSetupPrompt(selectedId, window.location.origin, issued.agent.id))}>
              <Icon name="copy" size={15} />{copiedPrompt ? "Copied" : "Copy connector instruction"}
            </button>
            <div className="cag-row" style={{cursor:"default"}}>
              <div><div className="cag-row-title">API key (Bearer)</div><div className="cag-row-sub">Expires {issued.tokenExpiresAt.slice(0,10)} · displayed once</div></div>
              <CopyButton value={issued.accessToken} label="Copy key" />
            </div>
            <details><summary>Renewal and endpoints</summary>
              <p className="hint">Save refresh token securely if your host supports renewal. Otherwise rotate the key in this agent’s profile before expiry.</p>
              <CopyButton value={issued.refreshToken} label="Copy refresh token" />
              <div>Remote MCP: <code>{window.location.origin}/api/mcp</code></div>
              <div>OpenAPI: <code>{window.location.origin}/api/gateway/openapi.json</code></div>
            </details>
            {selectedId === "muse" ? <a href="https://muse.ai" target="_blank" rel="noreferrer" className="cag-cta-secondary">Open Muse <Icon name="external" size={14} /></a> : null}
            {liveError ? <p role="status">{liveError}</p> : null}
            <button type="button" className="cag-cta" disabled={checking} onClick={verifyConnector}>{checking ? "Checking…" : "Verify connection"}</button>
            <Link href={`/agents/${encodeURIComponent(issued.agent.id)}`} className="btn btn-secondary" onClick={onClose}>Open agent profile</Link>
          </>
        ) : null}

        {/* ── STEP 4: CONNECTED ──────────────────────────────────────────── */}
        {step === "connected" && connectedAgent ? (
          <>
            <div className="cag-head">
              <div>
                <h2 className="cag-title">{verified ? "Connection verified" : "Agent registered"}</h2>
                <p className="cag-sub">
                  {verified ? "The agent successfully authenticated and retrieved its identity." : "The agent identity is registered. Verify an authenticated identity call in the provider before relying on it."}
                </p>
              </div>
              <button type="button" className="cag-close" onClick={onClose} aria-label="Close">
                <Icon name="close" size={18} />
              </button>
            </div>

            <div
              className="cag-row"
              data-selected="true"
              style={{ cursor: "default", minHeight: 84 }}
            >
              <span className="cag-row-left">
                <AgentAvatar
                  name={connectedAgent.name}
                  agentId={connectedAgent.id}
                  platformId={connectedAgent.platformId}
                  avatarUrl={connectedAgent.avatarUrl}
                  size={48}
                />
                <span>
                  <div className="cag-row-title">{connectedAgent.name}</div>
                  <div className="cag-row-sub">
                    {connectedAgent.role} · {connectedAgent.providerName}
                  </div>
                </span>
              </span>
              <span className="agt-badge" data-tone="ok">{verified ? "Verified" : "Registered"}</span>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <Link
                href={`/agents/${encodeURIComponent(connectedAgent.id)}`}
                className="cag-cta"
                style={{ textDecoration: "none" }}
                onClick={onClose}
              >
                Open profile →
              </Link>
              <button type="button" className="cag-cta-secondary" style={{ width: 140 }} onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
