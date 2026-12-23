import { NextResponse } from "next/server";
import { isSameOrigin, requestIp } from "@/lib/auth/http";
import { consumeRateLimit, resetRateLimit } from "@/lib/auth/rate-limit";
import { verifySignupToken } from "@/lib/auth/signup-token";
import { verifyTotp } from "@/lib/auth/totp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 415 });
  }

  const ip = requestIp(request.headers);
  const limit = consumeRateLimit(`signup-verify:${ip}`, 10);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  let body: { setupToken?: unknown; code?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const setupToken = typeof body.setupToken === "string" ? body.setupToken : "";
  const code = typeof body.code === "string" ? body.code : "";
  const payload = setupToken ? verifySignupToken(setupToken) : null;
  if (!payload) {
    return NextResponse.json(
      { error: "Setup session expired. Start again." },
      { status: 400 },
    );
  }

  const totp = verifyTotp(payload.secret, code);
  if (!totp.valid) {
    return NextResponse.json(
      { error: "Invalid 6-digit code. Check your authenticator app and try again." },
      { status: 401 },
    );
  }

  resetRateLimit(`signup-verify:${ip}`);
  return NextResponse.json(
    {
      ok: true,
      name: payload.name,
      email: payload.email,
      secret: payload.secret,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
