"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";

export function LoginForm({ next }: { next: string }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => setHydrated(true), []);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!password || code.replace(/\s/g, "").length !== 6) {
      setError("Enter your password and the 6-digit authentication code.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, code }),
      });
      if (response.ok) {
        window.location.assign(next);
        return;
      }
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(payload?.error || "Sign-in failed. Try again.");
      setCode("");
    } catch {
      setError("The panel could not be reached. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="login-form" onSubmit={onSubmit} action="/login" noValidate>
      <div className="field">
        <label className="field-label" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          autoFocus
          disabled={submitting}
          aria-invalid={Boolean(error)}
        />
      </div>

      <div className="field">
        <div className="login-2fa">
          <label className="field-label" htmlFor="code">
            <Icon name="key" size={12} />
            Authentication code
          </label>
          <span className="hint">TOTP · 30 s</span>
        </div>
        <input
          id="code"
          name="code"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          className="input mono"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          autoComplete="one-time-code"
          disabled={submitting}
          placeholder="000000"
          aria-invalid={Boolean(error)}
        />
      </div>

      {error ? (
        <div className="form-error" role="alert">
          <Icon name="alert" size={13} />
          <span>{error}</span>
        </div>
      ) : null}

      <button type="submit" className="btn btn-primary" disabled={submitting || !hydrated}>
        {submitting ? <span className="spinner" /> : null}
        {submitting ? "Verifying…" : "Sign in"}
      </button>
    </form>
  );
}
