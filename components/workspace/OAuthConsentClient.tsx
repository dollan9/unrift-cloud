"use client";

import { useState } from "react";
import type { PermissionProfile } from "@/lib/workspace/types";

const DESKTOP_SYNC_PERMISSIONS = [
  "Memory, Knowledge, Rules, Skills & Software Intelligence",
  "Projects, Tasks, Decisions, Channels & Roadmaps",
  "Checkpoints, Handoffs, Documents & Authorized Artifacts",
  "Workspace Preferences & Device Heartbeat",
];

export function OAuthConsentClient({
  clientName,
  clientId,
  redirectUri,
  codeChallenge,
  state,
  isFirstPartyDesktop = false,
  accountName = "Owner",
  accountEmail = "",
  workspaceName = "Default Workspace",
  deviceId = "",
  deviceName = "UNRIFT Desktop",
  platform = "linux",
  appVersion = "",
}: {
  clientName: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  isFirstPartyDesktop?: boolean;
  accountName?: string;
  accountEmail?: string;
  workspaceName?: string;
  deviceId?: string;
  deviceName?: string;
  platform?: string;
  appVersion?: string;
}) {
  const [profile, setProfile] = useState<PermissionProfile>("full_workspace");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          redirect_uri: redirectUri,
          code_challenge: codeChallenge,
          state,
          profile,
          device_id: deviceId || undefined,
          device_name: deviceName || undefined,
          platform: platform || undefined,
          app_version: appVersion || undefined,
        }),
      });
      const data = (await res.json()) as { redirectTo?: string; error?: string };
      if (!res.ok || !data.redirectTo) {
        setError(data.error || "Authorization failed");
        return;
      }
      window.location.assign(data.redirectTo);
    } catch {
      setError("Network error while authorizing connection.");
    } finally {
      setSubmitting(false);
    }
  }

  function cancel() {
    try {
      const target = new URL(redirectUri);
      target.searchParams.set("error", "access_denied");
      target.searchParams.set("error_description", "User cancelled authorization");
      if (state) target.searchParams.set("state", state);
      window.location.assign(target.toString());
    } catch {
      window.location.assign("/");
    }
  }

  if (isFirstPartyDesktop) {
    return (
      <div className="login-form" style={{ gap: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 19 }}>Authorize &amp; Connect</h2>
          <p className="hint" style={{ marginTop: 6, fontSize: 12.5 }}>
            Link your local <strong>UNRIFT Desktop</strong> installation to your private UNRIFT Cloud workspace.
          </p>
        </div>

        <div className="panel" style={{ padding: 14, display: "grid", gap: 8, fontSize: 12.5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span className="hint">Application</span>
            <strong>{clientName}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span className="hint">Installation</span>
            <span className="mono" style={{ fontSize: 11.5 }}>
              {deviceName} ({platform}{appVersion ? ` · v${appVersion}` : ""})
            </span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span className="hint">Cloud account</span>
            <span>{accountName}{accountEmail ? ` (${accountEmail})` : ""}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span className="hint">Workspace</span>
            <strong>{workspaceName}</strong>
          </div>
        </div>

        <div className="panel" style={{ padding: 14 }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 8, color: "var(--text-muted)" }}>
            Requested synchronization access
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, display: "grid", gap: 4 }}>
            {DESKTOP_SYNC_PERMISSIONS.map((perm) => (
              <li key={perm}>{perm}</li>
            ))}
          </ul>
          <p className="hint" style={{ margin: "10px 0 0", fontSize: 11 }}>
            Passwords, API keys, raw secrets, and account ownership settings are never synchronized or exposed.
          </p>
        </div>

        {error ? <div className="form-error" role="alert">{error}</div> : null}

        <div style={{ display: "grid", gap: 8 }}>
          <button type="button" className="btn btn-primary" onClick={() => void approve()} disabled={submitting}>
            {submitting ? "Connecting…" : "Authorize & Connect"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={cancel} disabled={submitting}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="login-form">
      <h2 style={{ margin: 0, fontSize: 18 }}>Authorize {clientName}</h2>
      <p className="hint">
        Redirect target: <code className="mono">{redirectUri}</code>
      </p>
      <div className="field">
        <label className="field-label" htmlFor="oauth-profile">Access profile</label>
        <select
          id="oauth-profile"
          className="input"
          value={profile}
          onChange={(e) => setProfile(e.target.value as PermissionProfile)}
        >
          <option value="full_workspace">Full Workspace Access (recommended)</option>
          <option value="collaborator">Project collaborator</option>
          <option value="readonly">Read-only</option>
        </select>
      </div>
      <p className="hint" style={{ fontSize: 11.5 }}>
        Protected owner actions (account settings, credential admin, hard rule activation, raw secrets) remain excluded.
      </p>
      {error ? <div className="form-error">{error}</div> : null}
      <div style={{ display: "grid", gap: 8 }}>
        <button type="button" className="btn btn-primary" onClick={() => void approve()} disabled={submitting}>
          {submitting ? "Authorizing…" : "Authorize & Connect"}
        </button>
        <button type="button" className="btn btn-secondary" onClick={cancel} disabled={submitting}>
          Cancel
        </button>
      </div>
    </div>
  );
}
