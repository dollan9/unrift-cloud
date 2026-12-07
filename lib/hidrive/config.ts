export const HIDRIVE_AUTHORIZE_URL = "https://my.hidrive.com/client/authorize";
export const HIDRIVE_TOKEN_URL = "https://my.hidrive.com/oauth2/token";
export const HIDRIVE_API_BASE_URL = "https://api.hidrive.strato.com/2.1";
export const HIDRIVE_SCOPE = "admin,rw";
export const HIDRIVE_DEFAULT_REDIRECT_URI =
  "https://unrift-cloud.vercel.app/api/hidrive/oauth/callback";
export const HIDRIVE_STATE_COOKIE = "unrift_hidrive_state";
export const HIDRIVE_STATE_TTL_SECONDS = 600;
export const HIDRIVE_TOKEN_COOKIE = "unrift_hidrive_token";
export const HIDRIVE_TOKEN_COOKIE_TTL_SECONDS = 365 * 24 * 60 * 60;

export function tokenCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: HIDRIVE_TOKEN_COOKIE_TTL_SECONDS,
  };
}

export interface HiDriveConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string;
  configured: boolean;
  tokenUrl?: string;
}

type Env = Record<string, string | undefined>;

export function getHiDriveConfig(env: Env = process.env): HiDriveConfig {
  const clientId = env.HIDRIVE_CLIENT_ID?.trim() || "";
  const clientSecret = env.HIDRIVE_CLIENT_SECRET?.trim() || "";
  return {
    clientId,
    clientSecret,
    redirectUri: env.HIDRIVE_REDIRECT_URI?.trim() || HIDRIVE_DEFAULT_REDIRECT_URI,
    scope: HIDRIVE_SCOPE,
    configured: Boolean(clientId && clientSecret),
    tokenUrl: env.HIDRIVE_TOKEN_URL?.trim() || undefined,
  };
}

export function getHiDriveStateSecret(env: Env = process.env): string | null {
  return env.HIDRIVE_STATE_SECRET?.trim() || env.SESSION_SECRET?.trim() || null;
}
