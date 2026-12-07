"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/PageHeader";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type {
  AdapterHealth,
  BackupFrequency,
  BackupPolicy,
  Device,
  PairingSession,
} from "@/lib/adapter/types";
import { formatFullDateTime } from "@/lib/format/time";
import { apiGet, apiPost } from "@/lib/client/api";
import { useUnriftEvents } from "@/lib/client/use-events";
import type { ThemePreference } from "@/lib/theme";

const CAPABILITY_LABELS: { key: keyof AdapterHealth["capabilities"]; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "storage", label: "Storage" },
  { key: "explorer", label: "Explorer" },
  { key: "downloads", label: "Downloads" },
  { key: "backups", label: "Backups" },
  { key: "restore", label: "Restore" },
  { key: "integrity", label: "Integrity" },
  { key: "pairing", label: "Pairing" },
  { key: "devices", label: "Devices" },
  { key: "policy", label: "Policy" },
  { key: "events", label: "Events" },
];

const DEVICE_KIND_LABEL: Record<Device["kind"], string> = {
  desktop: "Desktop",
  server: "Server",
  agent: "Agent",
  mobile: "Mobile",
};

function modeLabel(mode: AdapterHealth["mode"]) {
  return mode === "mock" ? "Mock · isolated" : mode === "live" ? "Live" : "Unconfigured";
}

function statusLabel(status: AdapterHealth["status"]) {
  return status === "connected" ? "Connected" : status === "degraded" ? "Degraded" : "Disconnected";
}


function SurfaceNote({
  icon,
  title,
  text,
  requires,
}: {
  icon: "plug" | "devices" | "restore";
  title: string;
  text: string;
  requires: string[];
}) {
  return (
    <div className="surface-note">
      <div className="surface-note-icon">
        <Icon name={icon} size={14} />
      </div>
      <div className="surface-note-main">
        <div className="surface-note-title">{title}</div>
        <p className="surface-note-text">{text}</p>
        <div className="surface-note-req">
          <span>Requires</span>
          {requires.map((item) => (
            <span className="badge badge-mono" key={item}>
              {item}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function PairingPanel({
  enabled,
  onPaired,
}: {
  enabled: boolean;
  onPaired: () => void;
}) {
  const notify = useToast();
  const [session, setSession] = useState<PairingSession | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const pairedRef = useRef(false);

  useEffect(() => {
    if (!session || session.status !== "waiting") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  useEffect(() => {
    if (!session || session.status !== "waiting") return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const data = await apiGet<{ pairing: PairingSession }>(
          `/api/settings/pairing/${encodeURIComponent(session.id)}`,
        );
        if (cancelled) return;
        setSession(data.pairing);
        if (data.pairing.status === "claimed" && !pairedRef.current) {
          pairedRef.current = true;
          notify({
            kind: "success",
            title: "Device paired",
            message: data.pairing.device
              ? `${data.pairing.device.name} was added to the device list.`
              : undefined,
          });
          onPaired();
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Pairing status unavailable");
        }
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session, notify, onPaired]);

  async function start() {
    setCreating(true);
    setError(null);
    pairedRef.current = false;
    try {
      if (session?.status === "waiting") {
        await fetch(`/api/settings/pairing/${session.id}`, {
          method: "DELETE",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        });
      }
      const data = await apiPost<{ pairing: PairingSession }>("/api/settings/pairing");
      setSession(data.pairing);
      setNow(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a pairing code");
    } finally {
      setCreating(false);
    }
  }

  async function cancel() {
    if (!session) return;
    setError(null);
    try {
      const response = await fetch(`/api/settings/pairing/${session.id}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("The pairing session could not be cancelled");
      const body = (await response.json()) as { pairing: PairingSession };
      setSession(body.pairing);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel pairing");
    }
  }

  async function copy() {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      notify({ kind: "success", title: "Pairing code copied" });
    } catch {
      notify({ kind: "error", title: "Clipboard unavailable", message: "Select the code and copy it manually." });
    }
  }

  const expiresIn = session
    ? Math.max(0, Math.floor((new Date(session.expiresAt).getTime() - now) / 1000))
    : 0;
  const countdown = `${String(Math.floor(expiresIn / 60)).padStart(2, "0")}:${String(
    expiresIn % 60,
  ).padStart(2, "0")}`;

  return (
    <div className="card-body" style={{ padding: 15 }}>
      <div className="flex-between" style={{ marginBottom: 10 }}>
        <div>
          <div className="setting-label">Pair a device</div>
          <div className="setting-desc">
            Short-lived, single-use codes. A device can only be paired once.
          </div>
        </div>
        {!enabled ? <span className="badge">Unavailable</span> : null}
      </div>

      {!enabled ? (
        <SurfaceNote
          icon="plug"
          title="Pairing requires a connection"
          text="After the handshake, issue a one-time code for each device. Codes expire after 10 minutes and can be claimed once."
          requires={["pairing", "devices"]}
        />
      ) : session?.status === "waiting" ? (
        <div className="pairing-box">
          <div className="pairing-code">
            <strong>{session.code}</strong>
            <button type="button" className="icon-button" onClick={copy} aria-label="Copy pairing code">
              <Icon name="copy" size={14} />
            </button>
          </div>
          <div className="pairing-foot">
            <span className="status-line">
              <span className={`dot ${expiresIn > 0 ? "dot-warning" : "dot-danger"}`} />
              {expiresIn > 0 ? `Expires in ${countdown}` : "Code expired"}
            </span>
            <div className="inline-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={cancel}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={start}
                disabled={creating}
              >
                <Icon name="refresh" size={12} />
                New code
              </button>
            </div>
          </div>
          <ol className="pairing-steps">
            <li>Open Unrift on the device you want to connect.</li>
            <li>Enter the one-time code above.</li>
            <li>Approve the pairing. This page updates automatically.</li>
          </ol>
        </div>
      ) : session?.status === "claimed" ? (
        <div className="callout callout-accent">
          <div className="callout-icon">
            <Icon name="circle-check" size={15} />
          </div>
          <div className="callout-main">
            <div className="callout-title">Device paired</div>
            <div className="callout-text">
              {session.device
                ? `${session.device.name} · ${DEVICE_KIND_LABEL[session.device.kind]} · ${session.device.platform}`
                : "The pairing was claimed."}
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={start}>
            Pair another
          </button>
        </div>
      ) : session ? (
        <div className="callout">
          <div className="callout-icon">
            <Icon name="alert" size={15} />
          </div>
          <div className="callout-main">
            <div className="callout-title">
              {session.status === "expired" ? "Code expired" : "Pairing cancelled"}
            </div>
            <div className="callout-text">
              Codes are valid for a short window. Generate a new one to continue.
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={start}>
            New code
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={start}
          disabled={creating}
        >
          {creating ? <span className="spinner" /> : <Icon name="key" size={13} />}
          Generate pairing code
        </button>
      )}

      {error ? (
        <p className="form-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function DevicesSection({
  devices,
  connected,
  onRefresh,
}: {
  devices: Device[];
  connected: boolean;
  onRefresh: () => void;
}) {
  const notify = useToast();
  const [target, setTarget] = useState<Device | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revoke() {
    if (!target) return;
    setRevoking(true);
    setError(null);
    try {
      await apiPost(`/api/settings/devices/${encodeURIComponent(target.id)}/revoke`);
      notify({
        kind: "success",
        title: "Device revoked",
        message: `${target.name} can no longer reach this workspace.`,
      });
      setTarget(null);
      onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The device could not be revoked");
    } finally {
      setRevoking(false);
    }
  }

  return (
    <section className="card settings-card" id="devices">
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">Devices & agents</h2>
          <p className="card-sub">
            Every client allowed to reach this Unrift instance. Revocation takes effect on the
            Unrift side.
          </p>
        </div>
        <div className="card-actions">
          <button
            type="button"
            className="icon-button"
            onClick={onRefresh}
            aria-label="Refresh devices"
            title="Refresh devices"
            disabled={!connected}
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>
      </header>

      {!connected ? (
        <div className="card-body" style={{ paddingTop: 0 }}>
          <SurfaceNote
            icon="devices"
            title="Device list unavailable"
            text="Registered desktops, servers and agents will appear here with platform, status and last seen. Revocation applies on the Unrift side."
            requires={["devices", "pairing"]}
          />
        </div>
      ) : devices.length === 0 ? (
        <div className="card-body">
          <EmptyState
            compact
            icon="devices"
            title="No devices registered"
            text="Pair a device to give it access to this workspace."
          />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table devices-table">
            <thead>
              <tr>
                <th>Device</th>
                <th>Kind</th>
                <th>Platform</th>
                <th>Status</th>
                <th>Last seen</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {devices.map((device) => (
                <tr key={device.id}>
                  <td>
                    <div className="cell-strong">{device.name}</div>
                    <div className="cell-mono meta">{device.id}</div>
                  </td>
                  <td data-label="Kind">{DEVICE_KIND_LABEL[device.kind]}</td>
                  <td data-label="Platform">
                    <div>{device.platform}</div>
                    <div className="meta">v{device.version}</div>
                  </td>
                  <td data-label="Status">
                    <span className="status-line">
                      <span
                        className={`dot ${
                          device.status === "online"
                            ? "dot-success"
                            : device.status === "idle"
                              ? "dot-warning"
                              : device.status === "revoked"
                                ? "dot-danger"
                                : "dot-muted"
                        }`}
                      />
                      {device.status.charAt(0).toUpperCase() + device.status.slice(1)}
                    </span>
                  </td>
                  <td className="cell-nowrap meta" data-label="Last seen">
                    {formatFullDateTime(device.lastSeenAt, "Europe/Stockholm")}
                  </td>
                  <td className="cell-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setTarget(device)}
                      disabled={device.status === "revoked"}
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title="Revoke device"
        description={target ? `${target.name} · ${target.id}` : undefined}
        busy={revoking}
        width={440}
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setTarget(null)}
              disabled={revoking}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={revoke}
              disabled={revoking}
            >
              {revoking ? <span className="spinner" /> : null}
              Revoke access
            </button>
          </>
        }
      >
        <p className="dialog-desc">
          The device will be disconnected immediately and cannot re-authenticate with its current
          credentials. You can pair it again with a new one-time code.
        </p>
        {error ? (
          <p className="form-error" role="alert" style={{ marginTop: 10 }}>
            {error}
          </p>
        ) : null}
      </Dialog>
    </section>
  );
}

function PolicySection({
  policy,
  connected,
  onPolicyChange,
}: {
  policy: BackupPolicy | null;
  connected: boolean;
  onPolicyChange: (policy: BackupPolicy) => void;
}) {
  const notify = useToast();
  const [frequency, setFrequency] = useState<BackupFrequency>(policy?.frequency ?? "daily");
  const [retentionDays, setRetentionDays] = useState(String(policy?.retentionDays ?? 30));
  const [keepLast, setKeepLast] = useState(String(policy?.keepLast ?? 14));
  const [alert, setAlert] = useState(String(policy?.alertThresholdPct ?? 85));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    setFrequency(policy?.frequency ?? "daily");
    setRetentionDays(String(policy?.retentionDays ?? 30));
    setKeepLast(String(policy?.keepLast ?? 14));
    setAlert(String(policy?.alertThresholdPct ?? 85));
    setConflict(false);
  }, [policy]);

  const dirty =
    Boolean(policy) &&
    (frequency !== policy?.frequency ||
      Number(retentionDays) !== policy?.retentionDays ||
      Number(keepLast) !== policy?.keepLast ||
      Number(alert) !== policy?.alertThresholdPct);

  async function reload() {
    setError(null);
    try {
      const data = await apiGet<{ policy: BackupPolicy }>("/api/settings/policy");
      onPolicyChange(data.policy);
      notify({ kind: "info", title: "Policy reloaded" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The policy could not be reloaded");
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!policy) return;
    setSaving(true);
    setError(null);
    setConflict(false);
    try {
      const response = await fetch("/api/settings/policy", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          version: policy.version,
          frequency,
          retentionDays: Number(retentionDays),
          keepLast: Number(keepLast),
          alertThresholdPct: Number(alert),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        policy?: BackupPolicy;
        error?: string;
        code?: string;
      };
      if (response.status === 409) {
        setConflict(true);
        setError(body.error ?? "The policy was changed by another session");
        return;
      }
      if (!response.ok || !body.policy) {
        throw new Error(body.error ?? "The policy could not be saved");
      }
      onPolicyChange(body.policy);
      notify({ kind: "success", title: "Backup policy saved" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The policy could not be saved");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card settings-card" id="backup-policy">
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">Backups & storage alerts</h2>
          <p className="card-sub">
            Frequency, retention and the capacity threshold that raises an alert.
          </p>
        </div>
        <div className="card-actions">
          {policy ? <span className="badge">v{policy.version}</span> : null}
        </div>
      </header>

      {!connected || !policy ? (
        <div className="card-body" style={{ paddingTop: 0 }}>
          <SurfaceNote
            icon="restore"
            title="Policy unavailable"
            text={
              connected
                ? "The policy could not be loaded from the adapter. Recheck the connection."
                : "Frequency, retention, minimum snapshots and the storage alert threshold are owned by the Unrift instance."
            }
            requires={["policy", "backups"]}
          />
        </div>
      ) : (
        <form onSubmit={save}>
          <div className="setting-row">
            <div>
              <div className="setting-label">Backup frequency</div>
              <div className="setting-desc">How often a new snapshot is created.</div>
            </div>
            <div className="setting-control">
              <select
                className="select"
                aria-label="Backup frequency"
                value={frequency}
                onChange={(event) => setFrequency(event.target.value as BackupFrequency)}
              >
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">Retention</div>
              <div className="setting-desc">Days to keep before snapshots age out. 1–365.</div>
            </div>
            <div className="setting-control">
              <div className="inline">
                <input
                  className="input"
                  type="number"
                  aria-label="Retention days"
                  min={1}
                  max={365}
                  value={retentionDays}
                  onChange={(event) => setRetentionDays(event.target.value)}
                  required
                />
                <span className="meta">days</span>
              </div>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">Keep last</div>
              <div className="setting-desc">Minimum snapshots retained regardless of age.</div>
            </div>
            <div className="setting-control">
              <div className="inline">
                <input
                  className="input"
                  type="number"
                  aria-label="Keep last snapshots"
                  min={1}
                  max={365}
                  value={keepLast}
                  onChange={(event) => setKeepLast(event.target.value)}
                  required
                />
                <span className="meta">snapshots</span>
              </div>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-label">Storage alert threshold</div>
              <div className="setting-desc">
                Raise a warning when capacity use exceeds this percentage. 50–99.
              </div>
            </div>
            <div className="setting-control">
              <div className="inline">
                <input
                  className="input"
                  type="number"
                  aria-label="Storage alert threshold"
                  min={50}
                  max={99}
                  value={alert}
                  onChange={(event) => setAlert(event.target.value)}
                  required
                />
                <span className="meta">%</span>
              </div>
            </div>
          </div>

          <div className="settings-footer">
            <span className="save-state">
              {error ? (
                <span className="form-error">{error}</span>
              ) : dirty ? (
                "Unsaved changes"
              ) : (
                `Saved ${formatFullDateTime(policy.updatedAt, "Europe/Stockholm")}`
              )}
            </span>
            {conflict ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={reload}>
                Reload policy
              </button>
            ) : null}
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!dirty || saving}
            >
              {saving ? <span className="spinner" /> : null}
              Save changes
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function AccountSection({
  account,
  session,
  timezone,
}: {
  account: { name: string; email: string };
  session: { sid: string; iat: number; exp: number };
  timezone: string;
}) {
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  return (
    <section className="card settings-card" id="account">
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">Account & security</h2>
          <p className="card-sub">Single operator. No registration, no shared accounts.</p>
        </div>
      </header>
      <div className="setting-row">
        <div>
          <div className="setting-label">Operator</div>
          <div className="setting-desc">The only account allowed to sign in to this panel.</div>
        </div>
        <div className="setting-control">
          <div className="value-readonly">
            <span>{account.name}</span>
            <span className="meta">{account.email}</span>
          </div>
        </div>
      </div>
      <div className="setting-row">
        <div>
          <div className="setting-label">Two-factor authentication</div>
          <div className="setting-desc">
            Time-based one-time codes (TOTP, 30-second period) are required at every sign-in.
          </div>
        </div>
        <div className="setting-control">
          <div className="value-readonly">
            <span className="status-line">
              <span className="dot dot-success" />
              Enabled
            </span>
            <span className="badge badge-verified">TOTP</span>
          </div>
        </div>
      </div>
      <div className="setting-row">
        <div>
          <div className="setting-label">Current session</div>
          <div className="setting-desc">
            Signed, HttpOnly cookie. The session expires automatically and is not stored in a
            database.
          </div>
        </div>
        <div className="setting-control">
          <div className="value-readonly">
            <span className="mono value-readonly-text">{session.sid.slice(0, 12)}…</span>
            <CopyButton
              value={session.sid}
              label="Copy session ID"
              size={12}
              title="Copy session ID"
            />
          </div>
          <span className="field-hint">
            Expires {formatFullDateTime(new Date(session.exp * 1000).toISOString(), timezone)} ·
            issued {formatFullDateTime(new Date(session.iat * 1000).toISOString(), timezone)} · 12h
            lifetime
          </span>
        </div>
      </div>
      <div className="setting-row">
        <div>
          <div className="setting-label">Timezone</div>
          <div className="setting-desc">All dates and times are rendered in this zone.</div>
        </div>
        <div className="setting-control">
          <div className="value-readonly">
            <span>{timezone}</span>
            <span className="badge">Fixed</span>
          </div>
        </div>
      </div>
      <div className="settings-footer">
        <span className="save-state">
          Sessions are stateless; signing out clears this browser only.
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={signOut} disabled={signingOut}>
          <Icon name="logout" size={13} />
          Sign out
        </button>
      </div>
    </section>
  );
}

function AppearanceSection({
  theme,
  onChange,
}: {
  theme: ThemePreference;
  onChange: (theme: ThemePreference) => void;
}) {
  const notify = useToast();
  const [saving, setSaving] = useState(false);

  const options: { value: ThemePreference; label: string; icon: "sun" | "moon" | "monitor" }[] = [
    { value: "light", label: "Light", icon: "sun" },
    { value: "dark", label: "Dark", icon: "moon" },
    { value: "system", label: "System", icon: "monitor" },
  ];

  async function apply(next: ThemePreference) {
    if (next === theme || saving) return;
    const previous = theme;
    setSaving(true);
    document.documentElement.dataset.theme = next;
    onChange(next);
    try {
      const response = await fetch("/api/theme", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      });
      if (!response.ok) throw new Error("Theme was not persisted");
    } catch (cause) {
      document.documentElement.dataset.theme = previous;
      onChange(previous);
      notify({
        kind: "error",
        title: "Theme not saved",
        message: cause instanceof Error ? cause.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card settings-card" id="appearance">
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">Appearance</h2>
          <p className="card-sub">Stored on this browser as a preference cookie.</p>
        </div>
      </header>
      <div className="setting-row">
        <div>
          <div className="setting-label">Theme</div>
          <div className="setting-desc">
            Light and dark are tuned separately. System follows the operating system.
          </div>
        </div>
        <div className="setting-control">
          <div className="segmented" role="group" aria-label="Theme preference">
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={theme === option.value}
                onClick={() => apply(option.value)}
                disabled={saving}
              >
                <Icon name={option.icon} size={13} />
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="setting-row">
        <div>
          <div className="setting-label">Language</div>
          <div className="setting-desc">The interface is English; dates use day-month order.</div>
        </div>
        <div className="setting-control">
          <div className="value-readonly">
            <span>English</span>
            <span className="badge">Fixed</span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function SettingsView({
  health: initialHealth,
  account,
  session,
  timezone,
  theme: initialTheme,
  policy: initialPolicy,
  devices: initialDevices,
}: {
  health: AdapterHealth;
  account: { name: string; email: string };
  session: { sid: string; iat: number; exp: number };
  timezone: string;
  theme: ThemePreference;
  policy: BackupPolicy | null;
  devices: Device[];
}) {
  const notify = useToast();
  const [health, setHealth] = useState(initialHealth);
  const [policy, setPolicy] = useState(initialPolicy);
  const [devices, setDevices] = useState(initialDevices);
  const [theme, setTheme] = useState(initialTheme);
  const [checking, setChecking] = useState(false);

  const connected = health.status === "connected";

  const refreshDevices = useCallback(async () => {
    if (!connected) return;
    try {
      const data = await apiGet<{ devices: Device[] }>("/api/settings/devices");
      setDevices(data.devices);
    } catch {
      // The section shows an empty state on the next render if the call fails.
    }
  }, [connected]);

  const refreshPolicy = useCallback(async () => {
    if (!connected) return;
    try {
      const data = await apiGet<{ policy: BackupPolicy }>("/api/settings/policy");
      setPolicy(data.policy);
    } catch {
      // Keep the last known policy; the save path surfaces conflicts explicitly.
    }
  }, [connected]);

  useUnriftEvents((event) => {
    if (event.type === "device.paired") void refreshDevices();
    if (
      event.type === "connection" &&
      event.payload &&
      (event.payload as { action?: string }).action === "policy.updated"
    ) {
      void refreshPolicy();
    }
  });

  async function recheck() {
    setChecking(true);
    try {
      const data = await apiGet<{ health: AdapterHealth }>("/api/health");
      const modeChanged = data.health.mode !== health.mode;
      setHealth(data.health);
      notify({
        kind: data.health.status === "connected" ? "success" : "info",
        title:
          data.health.status === "connected"
            ? "Connection healthy"
            : data.health.status === "degraded"
              ? "Connection degraded"
              : "Still disconnected",
        message: data.health.message ?? undefined,
      });
      if (modeChanged) {
        await refreshDevices();
        await refreshPolicy();
      }
    } catch (cause) {
      notify({
        kind: "error",
        title: "Recheck failed",
        message: cause instanceof Error ? cause.message : undefined,
      });
    } finally {
      setChecking(false);
    }
  }

  const streamEnabled = connected && health.capabilities.events;
  const enabledCapabilities = CAPABILITY_LABELS.filter(
    ({ key }) => health.capabilities[key],
  ).length;

  return (
    <>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <a href="#connection">Connection</a>
          <a href="#devices">Devices</a>
          <a href="#backup-policy">Backups</a>
          <a href="#account">Account</a>
          <a href="#appearance">Appearance</a>
        </nav>

        <div className="settings-content">
          <section className="card settings-card" id="connection">
            <header className="card-head">
              <div className="card-heading">
                <h2 className="card-title">Connection</h2>
                <p className="card-sub">
                  Handshake state and capabilities reported by the Unrift adapter.
                </p>
              </div>
              <div className="card-actions">
                <span
                  className={`badge ${
                    health.mode === "mock"
                      ? "badge-warning"
                      : health.status === "connected"
                        ? "badge-success"
                        : health.status === "degraded"
                          ? "badge-warning"
                          : ""
                  }`}
                >
                  {health.mode === "mock" ? "Test environment" : statusLabel(health.status)}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={recheck}
                  disabled={checking}
                >
                  {checking ? <span className="spinner" /> : <Icon name="refresh" size={12} />}
                  Recheck
                </button>
              </div>
            </header>

            <div className="setting-row">
              <div>
                <div className="setting-label">Mode</div>
                <div className="setting-desc">
                  Live reads a real Unrift instance. Mock is isolated test data.
                </div>
              </div>
              <div className="setting-control">
                <div className="value-readonly">
                  <span>{modeLabel(health.mode)}</span>
                  <span
                    className={`dot ${
                      health.status === "connected"
                        ? "dot-success"
                        : health.status === "degraded"
                          ? "dot-warning"
                          : "dot-muted"
                    }`}
                  />
                </div>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">Endpoint</div>
                <div className="setting-desc">Configured by the deployment environment.</div>
              </div>
              <div className="setting-control">
                <div className="value-readonly">
                  <span className="mono value-readonly-text">
                    {health.endpointLabel ?? "Not configured"}
                  </span>
                  <span className="inline-actions">
                    <span className="badge badge-mono">{health.protocolVersion}</span>
                    {health.endpointLabel ? (
                      <CopyButton
                        value={health.endpointLabel}
                        label="Copy adapter endpoint"
                        size={12}
                        title="Copy endpoint"
                      />
                    ) : null}
                  </span>
                </div>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">Health</div>
                <div className="setting-desc">Latency and the SSE bridge to the adapter.</div>
              </div>
              <div className="setting-control">
                <div className="value-readonly">
                  <span>{health.latencyMs !== null ? `${health.latencyMs} ms` : "—"}</span>
                  <span className="status-line">
                    <span
                      className={`dot ${
                        streamEnabled ? "dot-success" : health.capabilities.events ? "dot-warning" : "dot-muted"
                      }`}
                    />
                    <span className="meta">
                      {streamEnabled ? "Event stream active" : "Event stream inactive"}
                    </span>
                  </span>
                </div>
                <span className="field-hint">
                  {health.lastHandshakeAt
                    ? `Last handshake ${formatFullDateTime(health.lastHandshakeAt, timezone)}`
                    : "No handshake recorded"}
                </span>
              </div>
            </div>

            <div className="setting-row stacked">
              <div>
                <div className="setting-label">Capabilities</div>
                <div className="setting-desc">
                  {enabledCapabilities === 0
                    ? "No capabilities are enabled until the handshake completes."
                    : `${enabledCapabilities} of ${CAPABILITY_LABELS.length} capabilities enabled by the adapter.`}
                </div>
              </div>
              <div className="setting-control">
                <div className="pill-row">
                  {CAPABILITY_LABELS.map((capability) => {
                    const enabled = health.capabilities[capability.key];
                    return (
                      <span
                        className={`badge ${enabled ? "badge-verified" : ""}`}
                        key={capability.key}
                        title={enabled ? "Available" : "Not available"}
                      >
                        {enabled ? <Icon name="check" size={10} /> : null}
                        {capability.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            {health.mode === "unconfigured" ? (
              <div className="card-body" style={{ padding: 15 }}>
                <div className="callout callout-accent">
                  <div className="callout-icon">
                    <Icon name="info" size={15} />
                  </div>
                  <div className="callout-main">
                    <div className="callout-title">Operator setup required</div>
                    <div className="callout-text">
                      This deployment has no Unrift endpoint. Set the adapter environment
                      variables and redeploy — no credentials are entered in this interface.
                    </div>
                    <div className="env-block">
                      <div className="env-block-head">
                        <span>Environment</span>
                        <CopyButton
                          value={"UNRIFT_ADAPTER=http\nUNRIFT_BASE_URL=\nUNRIFT_API_TOKEN="}
                          label="Copy environment template"
                          size={12}
                          title="Copy environment template"
                        />
                      </div>
                      <div className="env-lines">
                        {"UNRIFT_ADAPTER=http\nUNRIFT_BASE_URL=\nUNRIFT_API_TOKEN="}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : health.mode === "mock" ? (
              <div className="card-body" style={{ padding: 15 }}>
                <div className="callout">
                  <div className="callout-icon">
                    <Icon name="alert" size={15} />
                  </div>
                  <div className="callout-main">
                    <div className="callout-title">Synthetic data</div>
                    <div className="callout-text">
                      The mock adapter is isolated from production. Pairing, devices and policy
                      changes here reset with the process.
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <PairingPanel enabled={connected && health.capabilities.pairing} onPaired={refreshDevices} />
          </section>

          <DevicesSection devices={devices} connected={connected} onRefresh={refreshDevices} />

          <PolicySection policy={policy} connected={connected} onPolicyChange={setPolicy} />

          <AccountSection account={account} session={session} timezone={timezone} />

          <AppearanceSection theme={theme} onChange={setTheme} />
        </div>
      </div>
    </>
  );
}
