import { HIDRIVE_AUTHORIZE_URL, HIDRIVE_TOKEN_URL, type HiDriveConfig } from "./config";
import { HiDriveConfigError, HiDriveOAuthError, oauthErrorFor } from "./errors";

export interface HiDriveTokens {
  accessToken: string;
  refreshToken: string | null;
  accessTokenExpiresAt: number;
  scope: string | null;
  tokenType: string;
  accountId: string | null;
  alias: string | null;
}

type FetchLike = typeof fetch;

interface TokenPayload {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  token_type?: unknown;
  scope?: unknown;
  userid?: unknown;
  alias?: unknown;
  error?: unknown;
  error_description?: unknown;
}

export function buildAuthorizeUrl(config: HiDriveConfig, state: string): string {
  const url = new URL(HIDRIVE_AUTHORIZE_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scope);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

async function postToken(
  config: HiDriveConfig,
  params: Record<string, string>,
  fetchImpl: FetchLike,
): Promise<TokenPayload> {
  if (!config.configured) {
    throw new HiDriveConfigError("HiDrive client credentials are not configured.");
  }

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    ...params,
  });

  let response: Response;
  try {
    response = await fetchImpl(config.tokenUrl ?? HIDRIVE_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HiDriveOAuthError("The HiDrive token endpoint could not be reached.", "network");
  }

  const payload = (await response.json().catch(() => null)) as TokenPayload | null;
  if (!response.ok) {
    const raw = typeof payload?.error === "string" ? payload.error : "error";
    const description =
      typeof payload?.error_description === "string" ? payload.error_description : "";
    const mapped =
      raw === "error" && response.status === 401 && /refresh token/i.test(description)
        ? "invalid_grant"
        : raw;
    throw oauthErrorFor(mapped, response.status);
  }
  if (!payload) {
    throw new HiDriveOAuthError("HiDrive returned an unreadable token response.", "invalid_response");
  }
  return payload;
}

function parseTokens(
  payload: TokenPayload,
  previousRefreshToken: string | null,
  now: number,
): HiDriveTokens {
  const accessToken = typeof payload.access_token === "string" ? payload.access_token : "";
  if (!accessToken) {
    throw new HiDriveOAuthError("HiDrive did not return an access token.", "invalid_response");
  }
  const expiresIn =
    typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in)
      ? payload.expires_in
      : 3600;
  const refreshToken =
    typeof payload.refresh_token === "string" && payload.refresh_token
      ? payload.refresh_token
      : previousRefreshToken;

  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: now + Math.max(60, expiresIn) * 1000,
    scope: typeof payload.scope === "string" ? payload.scope : null,
    tokenType: typeof payload.token_type === "string" ? payload.token_type : "Bearer",
    accountId: typeof payload.userid === "string" ? payload.userid : null,
    alias: typeof payload.alias === "string" ? payload.alias : null,
  };
}

export async function exchangeAuthorizationCode(
  config: HiDriveConfig,
  code: string,
  options: { fetchImpl?: FetchLike; now?: number } = {},
): Promise<HiDriveTokens> {
  const payload = await postToken(
    config,
    { grant_type: "authorization_code", code },
    options.fetchImpl ?? fetch,
  );
  return parseTokens(payload, null, options.now ?? Date.now());
}

export async function refreshAccessToken(
  config: HiDriveConfig,
  refreshToken: string,
  options: { fetchImpl?: FetchLike; now?: number } = {},
): Promise<HiDriveTokens> {
  const payload = await postToken(
    config,
    { grant_type: "refresh_token", refresh_token: refreshToken },
    options.fetchImpl ?? fetch,
  );
  return parseTokens(payload, refreshToken, options.now ?? Date.now());
}
