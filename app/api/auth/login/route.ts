import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth/config";
import { isSameOrigin, requestIp } from "@/lib/auth/http";
import { verifyPassword } from "@/lib/auth/password";
import {
  acceptTotpStep,
  consumeRateLimit,
  resetRateLimit,
} from "@/lib/auth/rate-limit";
import {
  createSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { verifyTotp } from "@/lib/auth/totp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 415 });
  }

  const ip = requestIp(request.headers);
  const limit = consumeRateLimit(`login:${ip}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  const config = getAuthConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Authentication is not configured for this deployment." },
      { status: 503 },
    );
  }

  let body: { password?: unknown; code?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  const code = typeof body.code === "string" ? body.code : "";
  if (!password || !code) {
    await sleep(250);
    return NextResponse.json(
      { error: "Enter your password and authentication code." },
      { status: 400 },
    );
  }

  const passwordOk = verifyPassword(password, config.passwordHash);
  const totp = verifyTotp(config.totpSecret, code);
  const stepOk =
    passwordOk &&
    totp.valid &&
    totp.step !== null &&
    acceptTotpStep("owner", totp.step);

  if (!passwordOk || !stepOk) {
    await sleep(350 + Math.floor(Math.random() * 150));
    return NextResponse.json(
      { error: "Invalid password or authentication code." },
      { status: 401 },
    );
  }

  resetRateLimit(`login:${ip}`);
  const { token } = await createSession(config.sessionSecret);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  response.headers.set("Cache-Control", "no-store");
  return response;
}
