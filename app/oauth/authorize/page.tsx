import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { FIRST_PARTY_DESKTOP_CLIENT_ID, getConnectionsStore } from "@/lib/connections/store";
import { OAuthConsentClient } from "@/components/workspace/OAuthConsentClient";
import { LogoMark, Wordmark } from "@/components/shell/Logo";

export const dynamic = "force-dynamic";

export default async function OAuthAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await getCurrentSession();
  const params = await searchParams;
  if (!session) {
    const qs = new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string"),
    ).toString();
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize${qs ? `?${qs}` : ""}`)}`);
  }

  const clientId = params.client_id ?? "";
  const redirectUri = params.redirect_uri ?? "";
  const codeChallenge = params.code_challenge ?? "";
  const codeChallengeMethod = params.code_challenge_method ?? "";
  const state = params.state ?? "";
  const deviceId = (params.device_id ?? "").slice(0, 128);
  const deviceName = (params.device_name ?? "UNRIFT Desktop").slice(0, 120);
  const platform = (params.platform ?? "linux").slice(0, 40);
  const appVersion = (params.app_version ?? "").slice(0, 40);

  const store = getConnectionsStore();
  const client = clientId ? await store.getOAuthClient(clientId) : null;
  const isFirstPartyDesktop = clientId === FIRST_PARTY_DESKTOP_CLIENT_ID;
  const valid = Boolean(
    client &&
      store.isAllowedRedirectUri(client, redirectUri) &&
      codeChallenge &&
      codeChallengeMethod === "S256" &&
      (!isFirstPartyDesktop || state.length >= 16),
  );
  const authConfig = getAuthConfig();

  return (
    <main className="login-shell">
      <section className="login-brand-panel" aria-label="Unrift Cloud">
        <div className="login-brand-top">
          <LogoMark size={30} />
          <Wordmark />
        </div>
        <div className="login-statement">
          <h1>{isFirstPartyDesktop ? "Connect UNRIFT Desktop." : "Authorize AI connection."}</h1>
          <p>
            {isFirstPartyDesktop
              ? "One account. One authorization. Keep your local intelligence workspace and UNRIFT Cloud in sync automatically."
              : "Grant once — the assistant refreshes automatically without your TOTP or browser session."}
          </p>
        </div>
        <div className="login-foot">
          <span>Unrift Cloud</span>
          <span className="meta-sep">·</span>
          <span>RFC 8252 · PKCE S256</span>
        </div>
      </section>
      <section className="login-form-panel">
        <div className="login-form-wrap">
          <div className="login-mobile-brand">
            <LogoMark />
            <Wordmark />
          </div>
          {!valid ? (
            <div className="ws-banner ws-banner-danger">
              <div>
                Invalid or unregistered OAuth PKCE S256 request. Loopback redirect URI, valid{" "}
                <code>code_challenge</code> (S256), and state are required.
              </div>
            </div>
          ) : (
            <OAuthConsentClient
              clientName={client!.clientName}
              clientId={clientId}
              redirectUri={redirectUri}
              codeChallenge={codeChallenge}
              state={state}
              isFirstPartyDesktop={isFirstPartyDesktop}
              accountName={authConfig?.accountName ?? process.env.AUTH_ACCOUNT_NAME?.trim() ?? "Owner"}
              accountEmail={authConfig?.accountEmail ?? process.env.AUTH_ACCOUNT_EMAIL?.trim() ?? "owner@unrift.local"}
              workspaceName="Default Workspace"
              deviceId={deviceId}
              deviceName={deviceName}
              platform={platform}
              appVersion={appVersion}
            />
          )}
        </div>
      </section>
    </main>
  );
}
