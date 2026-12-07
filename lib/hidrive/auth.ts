import { getHiDriveConfig } from "./config";
import { HiDriveOAuthError, HiDriveTokenStoreError } from "./errors";
import { refreshAccessToken } from "./oauth";
import {
  getHiDriveTokenStore,
  type StoredHiDriveTokens,
  type TokenStore,
} from "./token-store";

interface CachedAccessToken {
  refreshToken: string;
  accessToken: string;
  expiresAt: number;
}

let cached: CachedAccessToken | null = null;

type FetchLike = typeof fetch;

export function clearCachedHiDriveToken(): void {
  cached = null;
}

export async function getHiDriveAccessToken(
  options: {
    store?: TokenStore;
    fetchImpl?: FetchLike;
    now?: number;
    forceRefresh?: boolean;
  } = {},
): Promise<string> {
  const config = getHiDriveConfig();
  const store = options.store ?? getHiDriveTokenStore();
  const stored = await store.read();
  if (!stored?.refreshToken) {
    throw new HiDriveOAuthError("HiDrive is not connected.", "not_connected", 401);
  }

  const now = options.now ?? Date.now();
  if (!options.forceRefresh) {
    if (
      stored.accessToken &&
      stored.accessTokenExpiresAt > now + 60_000
    ) {
      return stored.accessToken;
    }
    if (
      cached &&
      cached.refreshToken === stored.refreshToken &&
      cached.expiresAt > now + 60_000
    ) {
      return cached.accessToken;
    }
  }

  const tokens = await refreshAccessToken(config, stored.refreshToken, {
    fetchImpl: options.fetchImpl,
    now,
  });
  const next: StoredHiDriveTokens = {
    ...stored,
    accessToken: tokens.accessToken,
    accessTokenExpiresAt: tokens.accessTokenExpiresAt,
    refreshToken: tokens.refreshToken ?? stored.refreshToken,
    scope: tokens.scope ?? stored.scope,
    tokenType: tokens.tokenType,
    accountId: tokens.accountId ?? stored.accountId,
    alias: tokens.alias ?? stored.alias,
    updatedAt: now,
  };

  try {
    await store.write(next);
  } catch (error) {
    const readOnly =
      error instanceof HiDriveTokenStoreError && error.code === "TOKEN_STORE_READ_ONLY";
    if (!readOnly) throw error;
  }

  cached = {
    refreshToken: next.refreshToken ?? stored.refreshToken,
    accessToken: next.accessToken,
    expiresAt: next.accessTokenExpiresAt,
  };
  return next.accessToken;
}
