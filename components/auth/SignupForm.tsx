"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";

type Step = "details" | "scan" | "done";

export function SignupForm({ next = "/" }: { next?: string }) {
  const [step, setStep] = useState<Step>("details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const verifyingRef = useRef(false);

  useEffect(() => setHydrated(true), []);

  async function onStartSignup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!name.trim() || !email.trim().includes("@")) {
      setError("Enter your name and a valid email address.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: email.trim() }),
      });
      const payload = (await response.json().catch(() => null)) as {
        qrDataUrl?: string;
        secret?: string;
        setupToken?: string;
        error?: string;
      } | null;
      if (!response.ok || !payload?.qrDataUrl || !payload.secret || !payload.setupToken) {
        setError(payload?.error || "Could not start authenticator setup.");
        return;
      }
      setQrDataUrl(payload.qrDataUrl);
      setSecret(payload.secret);
      setSetupToken(payload.setupToken);
      setStep("scan");
    } catch {
      setError("The panel could not be reached. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const verifyCode = useCallback(
    async (rawCode: string) => {
      const normalized = rawCode.replace(/\D/g, "");
      setError(null);
      if (normalized.length !== 6) {
        setError("Enter the 6-digit code from your authenticator app.");
        return;
      }
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      setSubmitting(true);
      try {
        const response = await fetch("/api/auth/signup/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setupToken, code: normalized }),
        });
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!response.ok || !payload?.ok) {
          setError(payload?.error || "Invalid code. Try again.");
          setCode("");
          return;
        }
        setStep("done");
      } catch {
        setError("The panel could not be reached. Check your connection and try again.");
      } finally {
        verifyingRef.current = false;
        setSubmitting(false);
      }
    },
    [setupToken],
  );

  function onCodeChange(event: React.ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (digits.length === 6 && hydrated && !verifyingRef.current) {
      void verifyCode(digits);
    }
  }

  async function copyEnv() {
    const text = `AUTH_TOTP_SECRET=${secret}\nAUTH_ACCOUNT_NAME=${name.trim()}\nAUTH_ACCOUNT_EMAIL=${email.trim()}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard unavailable. Copy the setup key manually.");
    }
  }

  if (step === "details") {
    return (
      <form className="login-form" onSubmit={onStartSignup} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="name">
            Name
          </label>
          <input
            id="name"
            name="name"
            type="text"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            autoFocus
            disabled={submitting}
            placeholder="Owner"
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            className="input"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            disabled={submitting}
            placeholder="you@example.com"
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
          {submitting ? "Preparing QR…" : "Continue to authenticator"}
        </button>
      </form>
    );
  }

  if (step === "scan") {
    return (
      <form
        className="login-form"
        onSubmit={(event) => {
          event.preventDefault();
          void verifyCode(code);
        }}
        noValidate
      >
        <p className="hint" style={{ marginBottom: 4 }}>
          Scan this QR code with your authenticator app, then enter the 6-digit code below.
        </p>

        <div style={{ display: "flex", justifyContent: "center", padding: "8px 0" }}>
          <img
            src={qrDataUrl}
            alt="Authenticator setup QR code"
            width={180}
            height={180}
            style={{ borderRadius: 8, background: "#fff", padding: 6 }}
          />
        </div>

        <div className="field">
          <span className="field-label">Manual setup key</span>
          <code className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>
            {secret}
          </code>
        </div>

        <div className="field">
          <div className="login-2fa">
            <label className="field-label" htmlFor="signup-code">
              <Icon name="key" size={12} />
              6-digit verification code
            </label>
            <span className="hint">TOTP · 30 s</span>
          </div>
          <input
            id="signup-code"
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
          {submitting ? "Verifying…" : "Verify & finish"}
        </button>
      </form>
    );
  }

  return (
    <div className="login-form">
      <div className="status-line" style={{ fontWeight: 500 }}>
        <span className="dot dot-success" />
        Authenticator app connected
      </div>
      <p className="hint">
        Your 6-digit code is verified. Set these environment variables in Vercel to activate this
        key for sign-in:
      </p>
      <div className="env-block">
        <div className="env-block-head">
          <span>Vercel Environment</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={copyEnv}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <div className="env-lines">
          {`AUTH_TOTP_SECRET=${secret}\nAUTH_ACCOUNT_NAME=${name.trim()}\nAUTH_ACCOUNT_EMAIL=${email.trim()}`}
        </div>
      </div>
      <Link
        href={next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login"}
        className="btn btn-primary"
        style={{ textAlign: "center" }}
      >
        {next.startsWith("/oauth/authorize")
          ? "Continue to sign in & authorize"
          : "Go to 6-digit sign in"}
      </Link>
    </div>
  );
}
