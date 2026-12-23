import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { isSameOrigin, requestIp } from "@/lib/auth/http";
import { consumeRateLimit } from "@/lib/auth/rate-limit";
import { generateTotpSecret, signSignupToken } from "@/lib/auth/signup-token";
import { totpUri } from "@/lib/auth/totp";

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
  const limit = consumeRateLimit(`signup:${ip}`, 10);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  let body: { name?: unknown; email?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!name || !email || !email.includes("@")) {
    return NextResponse.json(
      { error: "Enter your name and a valid email address." },
      { status: 400 },
    );
  }

  const secret = generateTotpSecret();
  const uri = totpUri(secret, email);
  const qrDataUrl = await QRCode.toDataURL(uri, { width: 200, margin: 1 });
  const setupToken = signSignupToken({ name, email, secret });

  return NextResponse.json(
    { qrDataUrl, secret, setupToken },
    { headers: { "Cache-Control": "no-store" } },
  );
}
