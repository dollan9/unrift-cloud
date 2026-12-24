"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import type { SecretKind, SecretMetadata } from "@/lib/secrets/store";

const KIND_LABELS: Record<SecretKind, string> = {
  api_key: "API key",
  token: "Token",
  password: "Password",
  other: "Other",
};

const REVEAL_MS = 30_000;

interface FormState {
  name: string;
  kind: SecretKind;
  value: string;
  endpoint: string;
  notes: string;
  expiresAt: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  kind: "api_key",
  value: "",
  endpoint: "",
  notes: "",
  expiresAt: "",
};

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "same-origin",
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & Record<string, unknown>;
  if (!response.ok) {
    throw new Error(payload.error || `Something went wrong (${response.status})`);
  }
  return payload as T;
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function SecretsClient({ initialSecrets }: { initialSecrets: SecretMetadata[] }) {
  const notify = useToast();
  const [secrets, setSecrets] = useState<SecretMetadata[]>(initialSecrets);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | SecretKind>("all");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(initialSecrets.length === 0);
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const revealTimers = useRef<Record<string, number>>({});

  useEffect(() => {
    const timers = revealTimers.current;
    return () => {
      for (const timer of Object.values(timers)) window.clearTimeout(timer);
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return secrets.filter((secret) => {
      if (kindFilter !== "all" && secret.kind !== kindFilter) return false;
      if (!q) return true;
      return [secret.name, secret.endpoint ?? "", secret.notes ?? "", KIND_LABELS[secret.kind]]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [secrets, query, kindFilter]);

  function hideRevealed(id: string) {
    setRevealed((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (revealTimers.current[id]) {
      window.clearTimeout(revealTimers.current[id]);
      delete revealTimers.current[id];
    }
  }

  async function toggleReveal(secret: SecretMetadata) {
    if (revealed[secret.id]) {
      hideRevealed(secret.id);
      return;
    }
    setBusyId(secret.id);
    try {
      const { value } = await api<{ value: string }>(`/api/secrets/${secret.id}/reveal`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setRevealed((prev) => ({ ...prev, [secret.id]: value }));
      setSecrets((prev) =>
        prev.map((s) =>
          s.id === secret.id ? { ...s, lastRevealedAt: new Date().toISOString() } : s,
        ),
      );
      revealTimers.current[secret.id] = window.setTimeout(() => hideRevealed(secret.id), REVEAL_MS);
    } catch (error) {
      notify({
        kind: "error",
        title: "Could not reveal value",
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function copyValue(secret: SecretMetadata) {
    setBusyId(secret.id);
    try {
      const value =
        revealed[secret.id] ??
        (
          await api<{ value: string }>(`/api/secrets/${secret.id}/reveal`, {
            method: "POST",
            body: JSON.stringify({}),
          })
        ).value;
      await navigator.clipboard.writeText(value);
      notify({ kind: "success", title: "Copied", message: secret.name });
    } catch (error) {
      notify({
        kind: "error",
        title: "Could not copy",
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(secret: SecretMetadata) {
    setEditingId(secret.id);
    setForm({
      name: secret.name,
      kind: secret.kind,
      value: "",
      endpoint: secret.endpoint ?? "",
      notes: secret.notes ?? "",
      expiresAt: secret.expiresAt ? secret.expiresAt.slice(0, 10) : "",
    });
    setFormOpen(true);
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    const body = {
      name: form.name,
      kind: form.kind,
      value: form.value || undefined,
      endpoint: form.endpoint || undefined,
      notes: form.notes || undefined,
      expiresAt: form.expiresAt || undefined,
    };
    try {
      if (editingId) {
        const { secret } = await api<{ secret: SecretMetadata }>(`/api/secrets/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        setSecrets((prev) => prev.map((s) => (s.id === secret.id ? secret : s)));
        hideRevealed(secret.id);
        notify({ kind: "success", title: "Updated", message: secret.name });
      } else {
        const { secret } = await api<{ secret: SecretMetadata }>("/api/secrets", {
          method: "POST",
          body: JSON.stringify(body),
        });
        setSecrets((prev) =>
          [...prev, secret].sort((a, b) => a.name.localeCompare(b.name, "en")),
        );
        notify({ kind: "success", title: "Saved encrypted", message: secret.name });
      }
      resetForm();
      setFormOpen(false);
    } catch (error) {
      notify({
        kind: "error",
        title: "Could not save",
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function remove(secret: SecretMetadata) {
    if (!window.confirm(`Delete "${secret.name}" permanently? This cannot be undone.`)) return;
    setBusyId(secret.id);
    try {
      await api(`/api/secrets/${secret.id}`, { method: "DELETE" });
      setSecrets((prev) => prev.filter((s) => s.id !== secret.id));
      hideRevealed(secret.id);
      if (editingId === secret.id) resetForm();
      notify({ kind: "success", title: "Deleted", message: secret.name });
    } catch (error) {
      notify({
        kind: "error",
        title: "Could not delete",
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="section-stack">
      <div className="flex flex-between gap-3" style={{ flexWrap: "wrap" }}>
        <div className="flex gap-2" style={{ flexWrap: "wrap" }}>
          <input
            className="input"
            placeholder="Search name, endpoint, note…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 260 }}
            aria-label="Search keys"
          />
          <select
            className="input"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as "all" | SecretKind)}
            aria-label="Filter by type"
          >
            <option value="all">All types</option>
            {(Object.keys(KIND_LABELS) as SecretKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            resetForm();
            setFormOpen((open) => !open);
          }}
        >
          <Icon name="plus" size={14} /> Add key
        </button>
      </div>

      {formOpen ? (
        <form className="card" onSubmit={submitForm}>
          <div className="card-head">
            <div className="card-heading">
              <div className="card-title">{editingId ? "Edit key" : "New key"}</div>
              <div className="card-sub">
                The value is encrypted with AES-256-GCM before it is stored and never shown in the list.
              </div>
            </div>
          </div>
          <div className="card-body">
            <div className="split-grid" style={{ gap: 12 }}>
              <label className="field">
                <span className="field-label">Name *</span>
                <input
                  className="input"
                  placeholder="e.g. GitHub token"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  maxLength={120}
                />
              </label>
              <label className="field">
                <span className="field-label">Type</span>
                <select
                  className="input"
                  value={form.kind}
                  onChange={(e) => setForm({ ...form, kind: e.target.value as SecretKind })}
                >
                  {(Object.keys(KIND_LABELS) as SecretKind[]).map((kind) => (
                    <option key={kind} value={kind}>
                      {KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field" style={{ marginTop: 12 }}>
              <span className="field-label">
                Value {editingId ? "(leave blank to keep the current value)" : "*"}
              </span>
              <input
                className="input mono"
                type="password"
                autoComplete="off"
                placeholder={editingId ? "••••••••" : "Paste the key or token here"}
                value={form.value}
                onChange={(e) => setForm({ ...form, value: e.target.value })}
                required={!editingId}
                maxLength={8192}
              />
            </label>
            <div className="split-grid" style={{ gap: 12, marginTop: 12 }}>
              <label className="field">
                <span className="field-label">Endpoint URL (optional)</span>
                <input
                  className="input mono"
                  type="url"
                  placeholder="https://api.example.com/v1"
                  value={form.endpoint}
                  onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                  maxLength={2048}
                />
                <span className="field-hint">Base URL this key belongs to, if there is one.</span>
              </label>
              <label className="field">
                <span className="field-label">Expires (optional)</span>
                <input
                  className="input"
                  type="date"
                  value={form.expiresAt}
                  onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
                />
              </label>
            </div>
            <label className="field" style={{ marginTop: 12 }}>
              <span className="field-label">Note (optional)</span>
              <input
                className="input"
                placeholder="e.g. production token for GitHub"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                maxLength={2000}
              />
            </label>
          </div>
          <div className="card-foot flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : editingId ? "Save changes" : "Save encrypted"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                resetForm();
                setFormOpen(false);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {secrets.length === 0 ? (
        <EmptyState
          icon="key"
          title="No saved keys yet"
          text="Store API keys and tokens that are only shown once. Values are encrypted before storage and can only be revealed by you while signed in."
        />
      ) : filtered.length === 0 ? (
        <EmptyState compact icon="search" title="No matches" text="Try another search or type." />
      ) : (
        <div className="row-list">
          {filtered.map((secret) => {
            const value = revealed[secret.id];
            const expires = formatDate(secret.expiresAt);
            const expired = secret.expiresAt ? new Date(secret.expiresAt).getTime() < Date.now() : false;
            return (
              <div className="row-item" key={secret.id}>
                <div className="row-main" style={{ minWidth: 0 }}>
                  <div className="row-title flex gap-2" style={{ alignItems: "center", flexWrap: "wrap" }}>
                    <Icon name="key" size={14} />
                    <span>{secret.name}</span>
                    <span className="badge">{KIND_LABELS[secret.kind]}</span>
                    {expires ? (
                      <span className={`badge ${expired ? "badge-danger" : "badge-warning"}`}>
                        {expired ? "Expired" : "Expires"} {expires}
                      </span>
                    ) : null}
                  </div>
                  <div className="mono" style={{ marginTop: 4, wordBreak: "break-all" }}>
                    {value ?? "••••••••••••"}
                  </div>
                  {secret.endpoint ? (
                    <div className="row-detail mono" style={{ wordBreak: "break-all" }}>
                      {secret.endpoint}
                    </div>
                  ) : null}
                  {secret.notes ? <div className="row-detail">{secret.notes}</div> : null}
                  <div className="row-detail">
                    Saved {formatDate(secret.createdAt)}
                    {secret.lastRevealedAt
                      ? ` · Last revealed ${formatDate(secret.lastRevealedAt)}`
                      : ""}
                    {value ? " · Hidden automatically after 30 seconds" : ""}
                  </div>
                </div>
                <div className="row-side flex gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => toggleReveal(secret)}
                    disabled={busyId === secret.id}
                  >
                    {value ? "Hide" : "Reveal"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyValue(secret)}
                    disabled={busyId === secret.id}
                  >
                    <Icon name="copy" size={13} /> Copy
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => startEdit(secret)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => remove(secret)}
                    disabled={busyId === secret.id}
                    aria-label={`Delete ${secret.name}`}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
