import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/current";
import { getConnectionsStore } from "@/lib/connections/store";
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
  const client = clientId ? await getConnectionsStore().getOAuthClient(clientId) : null;
  const valid = Boolean(client && client.redirectUris.includes(redirectUri) && codeChallenge && codeChallengeMethod === "S256");

  return (
    <main className="login-shell">
      <section className="login-brand-panel">
        <div className="login-brand-top"><LogoMark size={30} /><Wordmark /></div>
        <div className="login-statement">
          <h1>Authorize AI connection.</h1>
          <p>Grant once — the assistant refreshes automatically without your TOTP or browser session.</p>
        </div>
      </section>
      <section className="login-form-panel">
        <div className="login-form-wrap">
          {!valid ? (
            <div className="ws-banner ws-banner-danger">
              <div>Invalid or unregistered OAuth PKCE S256 request. Ensure the client registered via <code>/api/oauth/register</code>.</div>
            </div>
          ) : (
            <OAuthConsentClient
              clientName={client!.clientName}
              clientId={clientId}
              redirectUri={redirectUri}
              codeChallenge={codeChallenge}
              state={state}
            />
          )}
        </div>
      </section>
    </main>
  );
}
