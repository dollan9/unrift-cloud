import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/components/auth/LoginForm";
import { LogoMark, Wordmark } from "@/components/shell/Logo";
import { safeNextPath } from "@/lib/auth/http";

export const metadata: Metadata = {
  title: "Sign in",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);

  return (
    <main className="login-shell">
      <section className="login-brand-panel" aria-label="Unrift Cloud">
        <div className="login-brand-top">
          <LogoMark size={30} />
          <Wordmark />
        </div>

        <div className="login-statement">
          <h1>A quiet control room.</h1>
          <p>Projects, storage and protection in one place.</p>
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
            <h2>Sign in</h2>
            {next.startsWith("/oauth/authorize") ? (
              <p className="hint" style={{ marginTop: 6 }}>
                Sign in to finish connecting <strong>UNRIFT Desktop</strong>.
              </p>
            ) : null}
          </div>
          <LoginForm next={next} />
          <div style={{ marginTop: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span className="hint" style={{ fontSize: 12 }}>Need to connect an authenticator?</span>
            <Link
              href={next && next !== "/" ? `/signup?next=${encodeURIComponent(next)}` : "/signup"}
              className="btn btn-secondary btn-sm"
            >
              Sign up
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
