"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { HiDriveConnection } from "./HiDriveConnection";
import type {
  AdapterHealth,
  BackupFrequency,
  BackupPolicy,
  Device,
  PairingSession,
} from "@/lib/adapter/types";
import { formatDateTime, formatFullDateTime } from "@/lib/format/time";
import { apiGet, apiPost } from "@/lib/client/api";
import { useUnriftEvents } from "@/lib/client/use-events";
import type { HiDriveNotice, HiDriveStatus } from "@/lib/hidrive/status";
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

function PairingPanel({ enabled, onPaired }: { enabled: boolean; onPaired: () => void }) {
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
      notify({
        kind: "error",
        title: "Clipboard unavailable",
        message: "Select the code and copy it manually.",
      });
    }
  }

  const expiresIn = session
    ? Math.max(0, Math.floor((new Date(session.expiresAt).getTime() - now) / 1000))
    : 0;
  const countdown = `${String(Math.floor(expiresIn / 60)).padStart(2, "0")}:${String(
    expiresIn % 60,
  ).padStart(2, "0")}`;

  return (
    <div className="pairing-panel">
      {!enabled ? (
        <p className="empty-line">Pairing requires a connection.</p>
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
          <p className="meta">Enter this code in Unrift.</p>
        </div>
      ) : session?.status === "claimed" ? (
        <div className="pairing-claimed">
          <span className="status-line">
            <Icon name="circle-check" size={14} />
            <span>
              {session.device
                ? `${session.device.name} paired`
                : "Device paired"}
            </span>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={start}>
            Pair another
          </button>
        </div>
      ) : session ? (
        <div className="pairing-claimed">
          <span className="status-line">
            <Icon name="alert" size={14} />
            {session.status === "expired" ? "Code expired" : "Pairing cancelled"}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={start}>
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
  pairingEnabled,
  onRefresh,
}: {
  devices: Device[];
  connected: boolean;
  pairingEnabled: boolean;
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
    <section className="section" id="devices">
      <div className="section-head">
        <h2>Devices</h2>
        <span className="section-meta">{devices.length}</span>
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

      {!connected ? (
        <p className="empty-line">Connect Unrift to manage devices.</p>
      ) : devices.length === 0 ? (
        <p className="empty-line">No devices registered.</p>
      ) : (
        <div className="device-list">
          {devices.map((device) => (
            <div className="device-row" key={device.id}>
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
                title={device.status}
              />
              <div className="device-main">
                <div className="device-name">{device.name}</div>
                <div className="device-meta">
                  {DEVICE_KIND_LABEL[device.kind]} · {device.platform}
                </div>
              </div>
              <span className="device-seen tabular">
                {formatDateTime(device.lastSeenAt, "Europe/Stockholm")}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTarget(device)}
                disabled={device.status === "revoked"}
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}

      {connected ? (
        <details className="details">
          <summary>Pair a device</summary>
          <div className="details-body">
            <PairingPanel enabled={pairingEnabled} onPaired={onRefresh} />
          </div>
        </details>
      ) : null}

      <Dialog
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title="Revoke device"
        description={target ? target.name : undefined}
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
          The device loses access immediately. Pair it again with a new code.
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
      const changes: Record<string, unknown> = { version: policy.version };
      if (frequency !== policy.frequency) changes.frequency = frequency;
      if (Number(retentionDays) !== policy.retentionDays) {
        changes.retentionDays = Number(retentionDays);
      }
      if (Number(keepLast) !== policy.keepLast) changes.keepLast = Number(keepLast);
      if (Number(alert) !== policy.alertThresholdPct) {
        changes.alertThresholdPct = Number(alert);
      }
      const response = await fetch("/api/settings/policy", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(changes),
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
    <section className="section" id="backup-policy">
      <div className="section-head">
        <h2>Backups</h2>
        <span className="section-meta">{policy ? `v${policy.version}` : null}</span>
      </div>

      {!connected || !policy ? (
        <p className="empty-line">Connect Unrift to edit the backup policy.</p>
      ) : (
        <form onSubmit={save}>
          <div className="setting-row">
            <div className="setting-label">Frequency</div>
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
            <div className="setting-label">Retention</div>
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
            <div className="setting-label">Keep last</div>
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
            <div className="setting-label">Alert at</div>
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
                <span className="meta">% used</span>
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
                Reload
              </button>
            ) : null}
            {dirty ? (
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                {saving ? <span className="spinner" /> : null}
                Save changes
              </button>
            ) : null}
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
  theme,
  totpSetup,
  onThemeChange,
}: {
  account: { name: string; email: string };
  session: { sid: string; iat: number; exp: number };
  timezone: string;
  theme: ThemePreference;
  totpSetup: { qrDataUrl: string; secret: string } | null;
  onThemeChange: (theme: ThemePreference) => void;
}) {
  const notify = useToast();
  const [signingOut, setSigningOut] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  const options: { value: ThemePreference; label: string; icon: "sun" | "moon" | "monitor" }[] = [
    { value: "light", label: "Light", icon: "sun" },
    { value: "dark", label: "Dark", icon: "moon" },
    { value: "system", label: "System", icon: "monitor" },
  ];

  async function apply(next: ThemePreference) {
    if (next === theme || savingTheme) return;
    const previous = theme;
    setSavingTheme(true);
    document.documentElement.dataset.theme = next;
    onThemeChange(next);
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
      onThemeChange(previous);
      notify({
        kind: "error",
        title: "Theme not saved",
        message: cause instanceof Error ? cause.message : undefined,
      });
    } finally {
      setSavingTheme(false);
    }
  }

  return (
    <section className="section" id="account">
      <div className="section-head">
        <h2>Account</h2>
      </div>

      <div className="setting-row">
        <div className="setting-label">Appearance</div>
        <div className="setting-control">
          <div className="segmented" role="group" aria-label="Theme preference">
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={theme === option.value}
                onClick={() => apply(option.value)}
                disabled={savingTheme}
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
          <div className="setting-label">Operator</div>
          <div className="setting-meta">
            {account.name} · {account.email}
          </div>
        </div>
        <div className="setting-control setting-control-end">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={signOut}
            disabled={signingOut}
          >
            <Icon name="logout" size={13} />
            Sign out
          </button>
        </div>
      </div>

      <details className="details">
        <summary>Session</summary>
        <div className="details-body">
          <div className="kv">
            <div className="kv-row">
              <span className="kv-key">Sign-in</span>
              <span className="kv-value">
                <span className="status-line">
                  <span className="dot dot-success" />
                  Authenticator app (6-digit TOTP)
                </span>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Session</span>
              <span className="kv-value mono">{session.sid.slice(0, 12)}…</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Expires</span>
              <span className="kv-value">
                {formatFullDateTime(new Date(session.exp * 1000).toISOString(), timezone)}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Timezone</span>
              <span className="kv-value">{timezone}</span>
            </div>
          </div>
        </div>
      </details>

      {totpSetup ? (
        <details className="details">
          <summary>Authenticator app</summary>
          <div className="details-body">
            <p className="meta" style={{ marginBottom: 12 }}>
              Scan this QR code in your authenticator app to add or restore your 6-digit login code.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <img
                src={totpSetup.qrDataUrl}
                alt="Unrift Cloud authenticator QR code"
                width={160}
                height={160}
                style={{ borderRadius: 8, background: "#fff", padding: 6 }}
              />
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <div className="kv-key" style={{ marginBottom: 6 }}>
                  Setup key
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <code className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>
                    {totpSetup.secret}
                  </code>
                  <CopyButton
                    value={totpSetup.secret}
                    label="setup key"
                    size={13}
                    title="Copy setup key"
                  />
                </div>
              </div>
            </div>
          </div>
        </details>
      ) : null}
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
  hidrive,
  hidriveNotice,
  totpSetup,
}: {
  health: AdapterHealth;
  account: { name: string; email: string };
  session: { sid: string; iat: number; exp: number };
  timezone: string;
  theme: ThemePreference;
  policy: BackupPolicy | null;
  devices: Device[];
  hidrive: HiDriveStatus;
  hidriveNotice: HiDriveNotice | null;
  totpSetup: { qrDataUrl: string; secret: string } | null;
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
      // Keep the last known list; the empty state covers the first load.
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

  const enabledCapabilities = CAPABILITY_LABELS.filter(
    ({ key }) => health.capabilities[key],
  );
  const streamEnabled = connected && health.capabilities.events;

  return (
    <div className="settings-page">
      <section className="section" id="connection">
        <div className="section-head">
          <h2>Connection</h2>
          <span className="section-status">
            <span
              className={`dot ${
                health.status === "connected"
                  ? "dot-success"
                  : health.status === "degraded"
                    ? "dot-warning"
                    : "dot-muted"
              }`}
            />
            {health.mode === "mock" ? "Mock" : statusLabel(health.status)}
          </span>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">{health.endpointLabel ?? "Unrift adapter"}</div>
            <div className="setting-meta">
              {connected ? "Event stream active" : "Not connected"}
              {health.latencyMs !== null ? ` · ${health.latencyMs} ms` : ""}
            </div>
          </div>
          <div className="setting-control setting-control-end">
            <button
              type="button"
              className={`btn ${connected ? "btn-secondary" : "btn-primary"} btn-sm`}
              onClick={recheck}
              disabled={checking}
            >
              {checking ? <span className="spinner" /> : <Icon name="refresh" size={12} />}
              {connected ? "Recheck" : "Connect"}
            </button>
          </div>
        </div>

        <HiDriveConnection
          status={hidrive}
          notice={hidriveNotice}
          timezone={timezone}
        />

        <details className="details">
          <summary>Adapter details</summary>
          <div className="details-body">
            <div className="kv">
              <div className="kv-row">
                <span className="kv-key">Mode</span>
                <span className="kv-value">{modeLabel(health.mode)}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Protocol</span>
                <span className="kv-value mono">{health.protocolVersion}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Endpoint</span>
                <span className="kv-value mono">{health.endpointLabel ?? "Not configured"}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Handshake</span>
                <span className="kv-value">
                  {health.lastHandshakeAt
                    ? formatFullDateTime(health.lastHandshakeAt, timezone)
                    : "None"}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Stream</span>
                <span className="kv-value">
                  {!health.capabilities.events
                    ? "Not available"
                    : streamEnabled
                      ? "Active"
                      : "Inactive"}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Capabilities</span>
                <span className="kv-value">
                  {enabledCapabilities.length} of {CAPABILITY_LABELS.length}
                </span>
              </div>
            </div>

            <p className="meta" style={{ marginTop: 12 }}>
              {enabledCapabilities.length
                ? enabledCapabilities.map((item) => item.label).join(" · ")
                : "None enabled"}
            </p>

            {health.mode === "unconfigured" ? (
              <>
                <div className="env-block" style={{ marginTop: 14 }}>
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
                <p className="meta" style={{ marginTop: 8 }}>
                  Set these in Vercel, then redeploy.
                </p>
              </>
            ) : null}
            {health.mode === "mock" ? (
              <p className="meta" style={{ marginTop: 12 }}>
                Mock data resets with the process.
              </p>
            ) : null}
          </div>
        </details>
      </section>

      <DevicesSection
        devices={devices}
        connected={connected}
        pairingEnabled={connected && health.capabilities.pairing}
        onRefresh={refreshDevices}
      />

      <PolicySection policy={policy} connected={connected} onPolicyChange={setPolicy} />

      <AccountSection
        account={account}
        session={session}
        timezone={timezone}
        theme={theme}
        totpSetup={totpSetup}
        onThemeChange={setTheme}
      />
    </div>
  );
}
