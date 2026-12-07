import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/current";
import { buildAuthorizeUrl } from "@/lib/hidrive/oauth";
import {
  HIDRIVE_STATE_COOKIE,
  HIDRIVE_TOKEN_COOKIE,
  getHiDriveConfig,
  getHiDriveStateSecret,
} from "@/lib/hidrive/config";
import { createOAuthState, stateCookieOptions } from "@/lib/hidrive/state";
import { getHiDriveTokenStore } from "@/lib/hidrive/token-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function back(request: Request, reason: string): NextResponse {
  const url = new URL("/settings", request.url);
  url.searchParams.set("hidrive", reason);
  return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.redirect(new URL("/login?next=/settings", request.url));
  }

  const config = getHiDriveConfig();
  if (!config.configured) return back(request, "not_configured");
  const cookieValue = (await cookies()).get(HIDRIVE_TOKEN_COOKIE)?.value;
  if (getHiDriveTokenStore(process.env, { cookieValue }).kind === "env") {
    return back(request, "env_readonly");
  }

  const secret = getHiDriveStateSecret();
  if (!secret) return back(request, "not_configured");

  const state = createOAuthState(secret);
  const response = NextResponse.redirect(buildAuthorizeUrl(config, state), {
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set(
    HIDRIVE_STATE_COOKIE,
    state,
    stateCookieOptions(process.env.NODE_ENV === "production"),
  );
  return response;
}
