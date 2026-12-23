"use client";

import { useState } from "react";
import type { PermissionProfile } from "@/lib/workspace/types";

export function OAuthConsentClient({
  clientName,
  clientId,
  redirectUri,
  codeChallenge,
  state,
}: {
  clientName: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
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
      <button type="button" className="btn btn-primary" onClick={() => void approve()} disabled={submitting}>
        {submitting ? "Authorizing…" : "Approve connection"}
      </button>
    </div>
  );
}
