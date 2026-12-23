"use client";

import { useEffect, useState } from "react";
import { KnowledgeArchive } from "./KnowledgeArchive";
import { useRouter } from "next/navigation";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { apiPost } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format/time";
import type { HiDriveNotice, HiDriveStatus } from "@/lib/hidrive/status";

const NOTICE_TEXT: Record<
  HiDriveNotice,
  { title: string; message: string; kind: "success" | "error" | "info" }
> = {
  connected: {
    title: "HiDrive connected",
    message: "Tokens are stored server-side.",
    kind: "success",
  },
  not_configured: {
    title: "HiDrive keys missing",
    message: "Add HIDRIVE_CLIENT_ID and HIDRIVE_CLIENT_SECRET.",
    kind: "error",
  },
  env_readonly: {
    title: "Environment token",
    message: "Set HIDRIVE_REFRESH_TOKEN in the deployment.",
    kind: "info",
  },
  state_invalid: {
    title: "Authorization expired",
    message: "Start the connection again.",
    kind: "error",
  },
  access_denied: {
    title: "Access not granted",
    message: "No HiDrive tokens were stored.",
    kind: "info",
  },
  oauth_error: {
    title: "Authorization failed",
    message: "Try connecting again.",
    kind: "error",
  },
  callback_invalid: {
    title: "Callback incomplete",
    message: "Start the connection again.",
    kind: "error",
  },
  token_store: {
    title: "Token storage failed",
    message: "Check the token key and file path.",
    kind: "error",
  },
  credentials: {
    title: "Credentials rejected",
    message: "Check the Strato client id and secret.",
    kind: "error",
  },
  code_expired: {
    title: "Code expired",
    message: "Start the connection again.",
    kind: "error",
  },
  network: {
    title: "HiDrive unreachable",
    message: "Try again.",
    kind: "error",
  },
  exchange_failed: {
    title: "Token exchange failed",
    message: "Try again.",
    kind: "error",
  },
};

function statusLabel(status: HiDriveStatus): string {
  if (status.state === "connected") return "Connected";
  if (status.state === "pending") return "Pending";
  return "Disconnected";
}

function storeLabel(store: HiDriveStatus["store"]): string {
  if (store === "env") return "Environment variable";
  if (store === "cookie") return "Encrypted cookie";
  return "Encrypted file";
}

function statusMeta(status: HiDriveStatus): string {
  const base = statusLabel(status);
  if (status.message) return `${base} · ${status.message}`;
  if (status.state === "connected") {
    const account = status.alias ?? "Authorized";
    return `${base} · ${account} · ${storeLabel(status.store)}`;
  }
  if (status.state === "pending") return `${base} · Authorization in progress`;
  if (!status.configured) return `${base} · Client credentials missing`;
  if (status.store === "env") return `${base} · HIDRIVE_REFRESH_TOKEN missing`;
  return `${base} · No tokens stored`;
}

export function HiDriveConnection({
  status,
  notice,
  timezone,
}: {
  status: HiDriveStatus;
  notice: HiDriveNotice | null;
  timezone: string;
}) {
  const notify = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const text = NOTICE_TEXT[notice];
    notify({ kind: text.kind, title: text.title, message: text.message });
    const url = new URL(window.location.href);
    url.searchParams.delete("hidrive");
    window.history.replaceState(null, "", url.toString());
  }, [notice, notify]);

  async function disconnect() {
    setBusy(true);
    try {
      await apiPost("/api/hidrive/disconnect");
      notify({
        kind: "success",
        title: "HiDrive disconnected",
        message: "Local tokens were cleared.",
      });
      router.refresh();
    } catch (error) {
      notify({
        kind: "error",
        title: "Disconnect failed",
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  const canConnect = status.configured && status.store !== "env";
  const canDisconnect =
    status.writable && (status.state === "connected" || Boolean(status.message));
  const envTemplate = [
    "HIDRIVE_CLIENT_ID=",
    "HIDRIVE_CLIENT_SECRET=",
    `HIDRIVE_REDIRECT_URI=${status.redirectUri}`,
  ].join("\n");

  return (
    <>
      <div className="setting-row">
        <div>
          <div className="setting-label">
            <span className="status-line">
              <span
                className={`dot ${
                  status.state === "connected"
                    ? "dot-success"
                    : status.state === "pending"
                      ? "dot-warning"
                      : "dot-muted"
                }`}
              />
              HiDrive
            </span>
          </div>
          <div className="setting-meta">{statusMeta(status)}</div>
        </div>
        <div className="setting-control setting-control-end">
          {canDisconnect ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={disconnect}
              disabled={busy}
            >
              {busy ? <span className="spinner" /> : null}
              Disconnect
            </button>
          ) : canConnect ? (
            <a className="btn btn-primary btn-sm" href="/api/hidrive/oauth/start">
              <Icon name="link" size={12} />
              Connect HiDrive
            </a>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" disabled>
              <Icon name="link" size={12} />
              Connect HiDrive
            </button>
          )}
        </div>
      </div>

      <KnowledgeArchive connected={status.state === "connected" && status.store === "cookie"}/>
      <details className="details">
        <summary>HiDrive setup</summary>
        <div className="details-body">
          <div className="kv">
            <div className="kv-row">
              <span className="kv-key">Redirect URI</span>
              <span className="kv-value mono value-with-action">
                {status.redirectUri}
                <CopyButton
                  value={status.redirectUri}
                  label="redirect URI"
                  size={12}
                  title="Copy redirect URI"
                />
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Scope</span>
              <span className="kv-value mono">{status.scope}</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Token store</span>
              <span className="kv-value">
                {storeLabel(status.store)}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Account</span>
              <span className="kv-value">{status.alias ?? "Not connected"}</span>
            </div>
            {status.tokenExpiresAt ? (
              <div className="kv-row">
                <span className="kv-key">Access token</span>
                <span className="kv-value">
                  {formatDateTime(status.tokenExpiresAt, timezone)}
                </span>
              </div>
            ) : null}
          </div>

          {!status.configured ? (
            <>
              <div className="env-block" style={{ marginTop: 14 }}>
                <div className="env-block-head">
                  <span>Environment</span>
                  <CopyButton
                    value={envTemplate}
                    label="HiDrive environment template"
                    size={12}
                    title="Copy environment template"
                  />
                </div>
                <div className="env-lines">{envTemplate}</div>
              </div>
              <p className="meta" style={{ marginTop: 8 }}>
                Add these in Vercel, then redeploy.
              </p>
            </>
          ) : status.state === "disconnected" ? (
            <p className="meta" style={{ marginTop: 12 }}>
              Register this redirect URI at Strato.
            </p>
          ) : null}

          {status.store === "env" ? (
            <p className="meta" style={{ marginTop: 12 }}>
              Read-only token from the environment.
            </p>
          ) : status.store === "cookie" ? (
            <p className="meta" style={{ marginTop: 12 }}>
              Encrypted, HttpOnly cookie. Enabling the archive also stores an encrypted background grant. Disconnect clears both.
            </p>
          ) : null}
        </div>
      </details>
    </>
  );
}
