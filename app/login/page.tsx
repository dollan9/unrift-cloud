import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/LoginForm";
import { Icon } from "@/components/ui/Icon";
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
          <div className="eyebrow">
            <span className="dot dot-accent" />
            Private control panel
          </div>
          <h1>A quiet control room for the work that matters.</h1>
          <p>
            Projects, knowledge, storage and protection in one place. One operator,
            one workspace — connected to Unrift without ceremony.
          </p>

          <div className="login-facts">
            <div className="login-fact">
              <Icon name="shield" size={13} />
              <span>Signed, HTTP-only session</span>
              <span className="fact-value">12 h</span>
            </div>
            <div className="login-fact">
              <Icon name="key" size={13} />
              <span>Password + TOTP required</span>
              <span className="fact-value">2FA</span>
            </div>
            <div className="login-fact">
              <Icon name="lock" size={13} />
              <span>Storage access is read-only</span>
              <span className="fact-value">RO</span>
            </div>
            <div className="login-fact">
              <Icon name="clock" size={13} />
              <span>Operator timezone</span>
              <span className="fact-value">Europe/Stockholm</span>
            </div>
          </div>
        </div>

        <div className="login-foot">
          <span>Unrift Cloud</span>
          <span className="meta-sep">·</span>
          <span>Single operator</span>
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
            <p>Access is restricted to the Unrift operator.</p>
          </div>
          <LoginForm next={next} />
          <div className="login-secure">
            <Icon name="lock" size={13} />
            <span>
              Password + TOTP. Sessions are signed, HTTP-only and expire after 12
              hours.
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}
