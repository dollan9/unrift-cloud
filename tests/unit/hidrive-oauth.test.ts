import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildAuthorizeUrl,
  exchangeAuthorizationCode,
  refreshAccessToken,
} from "@/lib/hidrive/oauth";
import type { HiDriveConfig } from "@/lib/hidrive/config";
import {
  HIDRIVE_DEFAULT_REDIRECT_URI,
  HIDRIVE_SCOPE,
} from "@/lib/hidrive/config";
import {
  createOAuthState,
  stateCookieOptions,
  verifyOAuthState,
} from "@/lib/hidrive/state";
import {
  clearCachedHiDriveToken,
  getHiDriveAccessToken,
} from "@/lib/hidrive/auth";
import { FileTokenStore } from "@/lib/hidrive/token-store";
import { createMockHiDrive, mockCredentials, type MockHiDrive } from "../hidrive/mock-hidrive";

const secret = "a".repeat(48);
const now = 1_700_000_000_000;

function configFor(mock: MockHiDrive, overrides: Partial<HiDriveConfig> = {}): HiDriveConfig {
  return {
    clientId: mockCredentials.clientId,
    clientSecret: mockCredentials.clientSecret,
    redirectUri: HIDRIVE_DEFAULT_REDIRECT_URI,
    scope: HIDRIVE_SCOPE,
    configured: true,
    tokenUrl: mock.tokenUrl,
    ...overrides,
  };
}

describe("HiDrive OAuth state", () => {
  it("signs and verifies a state value", () => {
    const state = createOAuthState(secret, now);
    expect(state.split(".")).toHaveLength(3);
    expect(verifyOAuthState(secret, state, now)).toBe(true);
  });

  it("rejects tampered, expired and foreign states", () => {
    const state = createOAuthState(secret, now);
    expect(verifyOAuthState(secret, `${state.slice(0, -1)}x`, now)).toBe(false);
    expect(verifyOAuthState(`${secret}x`, state, now)).toBe(false);
    expect(verifyOAuthState(secret, state, now + 601_000)).toBe(false);
    expect(verifyOAuthState(secret, "not-a-state", now)).toBe(false);
  });

  it("uses a short-lived http-only cookie", () => {
    expect(stateCookieOptions(true)).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      maxAge: 600,
      path: "/",
    });
  });
});

describe("HiDrive authorize URL", () => {
  it("requests a code with the exact redirect URI", () => {
    const url = new URL(
      buildAuthorizeUrl(
        {
          clientId: "client id",
          clientSecret: "secret",
          redirectUri: HIDRIVE_DEFAULT_REDIRECT_URI,
          scope: HIDRIVE_SCOPE,
          configured: true,
        },
        "state-value",
      ),
    );
    expect(url.origin + url.pathname).toBe("https://my.hidrive.com/client/authorize");
    expect(url.searchParams.get("client_id")).toBe("client id");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("admin,rw");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://unrift-cloud.vercel.app/api/hidrive/oauth/callback",
    );
    expect(url.searchParams.get("state")).toBe("state-value");
  });
});

describe("HiDrive OAuth token exchange", () => {
  let mock: MockHiDrive;

  beforeAll(async () => {
    mock = await createMockHiDrive();
  });

  afterAll(async () => {
    await mock.close();
  });

  it("exchanges an authorization code for tokens", async () => {
    const tokens = await exchangeAuthorizationCode(configFor(mock), "valid-code", { now });
    expect(tokens).toMatchObject({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      scope: "admin,rw",
      tokenType: "Bearer",
      accountId: "user-1",
      alias: "operator",
    });
    expect(tokens.accessTokenExpiresAt).toBe(now + 3_600_000);

    const body = new URLSearchParams(mock.requests.at(-1)!.body);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("valid-code");
    expect(body.has("redirect_uri")).toBe(false);
  });

  it("refreshes an access token", async () => {
    const tokens = await refreshAccessToken(configFor(mock), "refresh-1", { now });
    expect(tokens.accessToken).toBe("access-2");
    expect(tokens.refreshToken).toBe("refresh-1");
  });

  it("maps invalid grants and clients without leaking descriptions", async () => {
    await expect(
      exchangeAuthorizationCode(configFor(mock), "wrong-code"),
    ).rejects.toMatchObject({ oauthError: "invalid_grant", status: 400 });

    await expect(
      exchangeAuthorizationCode(
        configFor(mock, { clientSecret: "wrong-secret" }),
        "valid-code",
      ),
    ).rejects.toMatchObject({ oauthError: "invalid_client", status: 400 });

    await expect(
      refreshAccessToken(configFor(mock), "expired"),
    ).rejects.toMatchObject({ oauthError: "invalid_grant", status: 401 });
  });

  it("refreshes and persists an expired access token", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unrift-hidrive-oauth-"));
    const store = new FileTokenStore({
      filePath: join(dir, "token.enc"),
      keyMaterial: Buffer.alloc(32, 1).toString("base64"),
    });
    await store.write({
      accessToken: "old-access",
      refreshToken: "refresh-1",
      accessTokenExpiresAt: now - 1,
      scope: "admin,rw",
      tokenType: "Bearer",
      accountId: "user-1",
      alias: "operator",
      updatedAt: now - 10_000,
    });

    const previous = {
      clientId: process.env.HIDRIVE_CLIENT_ID,
      clientSecret: process.env.HIDRIVE_CLIENT_SECRET,
      tokenUrl: process.env.HIDRIVE_TOKEN_URL,
    };
    process.env.HIDRIVE_CLIENT_ID = mockCredentials.clientId;
    process.env.HIDRIVE_CLIENT_SECRET = mockCredentials.clientSecret;
    process.env.HIDRIVE_TOKEN_URL = mock.tokenUrl;
    clearCachedHiDriveToken();
    try {
      await expect(getHiDriveAccessToken({ store })).resolves.toBe("access-2");
      await expect(store.read()).resolves.toMatchObject({
        accessToken: "access-2",
        refreshToken: "refresh-1",
      });
    } finally {
      clearCachedHiDriveToken();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
});
