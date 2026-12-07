import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { constantTimeEqual } from "@/lib/auth/base64url";
import { getCurrentSession } from "@/lib/auth/current";
import {
  HIDRIVE_STATE_COOKIE,
  HIDRIVE_TOKEN_COOKIE,
  getHiDriveConfig,
  getHiDriveStateSecret,
  tokenCookieOptions,
} from "@/lib/hidrive/config";
import { HiDriveOAuthError, HiDriveTokenStoreError } from "@/lib/hidrive/errors";
import { exchangeAuthorizationCode } from "@/lib/hidrive/oauth";
import { stateCookieOptions, verifyOAuthState } from "@/lib/hidrive/state";
import {
  encryptTokenCookie,
  getHiDriveTokenStore,
  tokenKeyMaterial,
} from "@/lib/hidrive/token-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SECURE = process.env.NODE_ENV === "production";

function finish(request: Request, reason: string): NextResponse {
  const url = new URL("/settings", request.url);
  url.searchParams.set("hidrive", reason);
  const response = NextResponse.redirect(url, {
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set(HIDRIVE_STATE_COOKIE, "", {
    ...stateCookieOptions(SECURE),
    maxAge: 0,
  });
  return response;
}

function failureCode(error: unknown): string {
  if (error instanceof HiDriveTokenStoreError) return "token_store";
  if (error instanceof HiDriveOAuthError) {
    if (error.oauthError === "invalid_client") return "credentials";
    if (error.oauthError === "invalid_grant") return "code_expired";
    if (error.oauthError === "network") return "network";
    return "exchange_failed";
  }
  return "exchange_failed";
}

export async function GET(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.redirect(new URL("/login?next=/settings", request.url));
  }

  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const cookieState = (await cookies()).get(HIDRIVE_STATE_COOKIE)?.value;
  const secret = getHiDriveStateSecret();

  if (
    !secret ||
    !state ||
    !cookieState ||
    !constantTimeEqual(state, cookieState) ||
    !verifyOAuthState(secret, state)
  ) {
    return finish(request, "state_invalid");
  }

  const denied = url.searchParams.get("error");
  if (denied) {
    return finish(request, denied === "access_denied" ? "access_denied" : "oauth_error");
  }

  const code = url.searchParams.get("code");
  if (!code) return finish(request, "callback_invalid");

  const config = getHiDriveConfig();
  if (!config.configured) return finish(request, "not_configured");

  const cookieStore = await cookies();
  const store = getHiDriveTokenStore(process.env, {
    cookieValue: cookieStore.get(HIDRIVE_TOKEN_COOKIE)?.value,
  });
  if (store.kind === "env") return finish(request, "env_readonly");

  try {
    const tokens = await exchangeAuthorizationCode(config, code);
    const now = Date.now();
    if (store.kind === "cookie") {
      if (!tokens.refreshToken) {
        throw new HiDriveTokenStoreError(
          "HiDrive did not return a refresh token.",
          "TOKEN_STORE_WRITE",
        );
      }
      const value = encryptTokenCookie(
        {
          accessToken: "",
          refreshToken: tokens.refreshToken,
          accessTokenExpiresAt: 0,
          scope: tokens.scope,
          tokenType: tokens.tokenType,
          accountId: tokens.accountId,
          alias: tokens.alias,
          updatedAt: now,
        },
        tokenKeyMaterial(),
      );
      const response = finish(request, "connected");
      response.cookies.set(
        HIDRIVE_TOKEN_COOKIE,
        value,
        tokenCookieOptions(SECURE),
      );
      return response;
    }
    await store.write({ ...tokens, updatedAt: now });
    return finish(request, "connected");
  } catch (error) {
    return finish(request, failureCode(error));
  }
}
