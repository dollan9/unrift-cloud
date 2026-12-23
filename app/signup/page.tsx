import type { Metadata } from "next";
import Link from "next/link";
import { SignupForm } from "@/components/auth/SignupForm";
import { LogoMark, Wordmark } from "@/components/shell/Logo";
import { safeNextPath } from "@/lib/auth/http";

export const metadata: Metadata = {
  title: "Sign up",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const loginHref = next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login";

  return (
    <main className="login-shell">
      <section className="login-brand-panel" aria-label="Unrift Cloud">
        <div className="login-brand-top">
          <LogoMark size={30} />
          <Wordmark />
        </div>

        <div className="login-statement">
          <h1>Connect your authenticator.</h1>
          <p>Scan once, then sign in with only your 6-digit code.</p>
        </div>

        <div className="login-foot">
          <span>Unrift Cloud</span>
          <span className="meta-sep">·</span>
          <span>Adapter v1.0</span>
        </div>
      </section>

      <section className="login-form-panel">
        <div className="login-form-wrap">
          <div className="login-mobile-brand">
            <LogoMark />
            <Wordmark />
          </div>
          <div className="login-form-head">
            <h2>Create account</h2>
            {next.startsWith("/oauth/authorize") ? (
              <p className="hint" style={{ marginTop: 6 }}>
                After setup, you will return directly to authorize <strong>UNRIFT Desktop</strong>.
              </p>
            ) : null}
          </div>
          <SignupForm next={next} />
          <div
            style={{
              marginTop: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <span className="hint" style={{ fontSize: 12 }}>
              Already connected?
            </span>
            <Link href={loginHref} className="btn btn-secondary btn-sm">
              Sign in
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
