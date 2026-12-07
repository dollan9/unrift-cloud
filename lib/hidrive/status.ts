import { getHiDriveConfig } from "./config";
import { messageForError } from "./errors";
import { getHiDriveTokenStore, type TokenStore } from "./token-store";

export type HiDriveConnectionState = "connected" | "pending" | "disconnected";

export type HiDriveNotice =
  | "connected"
  | "not_configured"
  | "env_readonly"
  | "state_invalid"
  | "access_denied"
  | "oauth_error"
  | "callback_invalid"
  | "token_store"
  | "credentials"
  | "code_expired"
  | "network"
  | "exchange_failed";

const NOTICES = new Set<string>([
  "connected",
  "not_configured",
  "env_readonly",
  "state_invalid",
  "access_denied",
  "oauth_error",
  "callback_invalid",
  "token_store",
  "credentials",
  "code_expired",
  "network",
  "exchange_failed",
]);

export function parseHiDriveNotice(
  value: string | string[] | undefined,
): HiDriveNotice | null {
  if (typeof value !== "string" || !NOTICES.has(value)) return null;
  return value as HiDriveNotice;
}

export interface HiDriveStatus {
  state: HiDriveConnectionState;
  configured: boolean;
  store: "file" | "env" | "cookie";
  writable: boolean;
  alias: string | null;
  accountId: string | null;
  tokenExpiresAt: string | null;
  redirectUri: string;
  scope: string;
  message: string | null;
}

type Env = Record<string, string | undefined>;

export async function getHiDriveStatus(
  options: {
    pending?: boolean;
    env?: Env;
    store?: TokenStore;
    cookieValue?: string | null;
  } = {},
): Promise<HiDriveStatus> {
  const config = getHiDriveConfig(options.env);
  const store =
    options.store ??
    getHiDriveTokenStore(options.env, { cookieValue: options.cookieValue });
  let alias: string | null = null;
  let accountId: string | null = null;
  let tokenExpiresAt: string | null = null;
  let scope = config.scope;
  let connected = false;
  let message: string | null = null;

  try {
    const tokens = await store.read();
    if (tokens) {
      connected = true;
      alias = tokens.alias;
      accountId = tokens.accountId;
      scope = tokens.scope ?? config.scope;
      tokenExpiresAt =
        tokens.accessTokenExpiresAt > 0
          ? new Date(tokens.accessTokenExpiresAt).toISOString()
          : null;
    }
  } catch (error) {
    message = messageForError(error);
  }

  return {
    state: connected ? "connected" : options.pending ? "pending" : "disconnected",
    configured: config.configured,
    store: store.kind,
    writable: store.kind !== "env",
    alias,
    accountId,
    tokenExpiresAt,
    redirectUri: config.redirectUri,
    scope,
    message,
  };
}
