"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";

export function LoginForm({ next }: { next: string }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => setHydrated(true), []);

  const submitCode = useCallback(
    async (rawCode: string) => {
      const normalized = rawCode.replace(/\D/g, "");
      setError(null);
      if (normalized.length !== 6) {
        setError("Enter the 6-digit authentication code.");
        return;
      }
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const response = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: normalized }),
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
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [next],
  );

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitCode(code);
  }

  function onCodeChange(event: React.ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (digits.length === 6 && hydrated && !submittingRef.current) {
      void submitCode(digits);
    }
  }

  return (
    <form className="login-form" onSubmit={onSubmit} action="/login" noValidate>
      <div className="field">
        <div className="login-2fa">
          <label className="field-label" htmlFor="code">
            <Icon name="key" size={12} />
            Authentication code
          </label>
          <span className="hint">Authenticator · 6 digits</span>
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
          onChange={onCodeChange}
          autoComplete="one-time-code"
          autoFocus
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
