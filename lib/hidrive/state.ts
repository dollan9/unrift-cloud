import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HIDRIVE_STATE_TTL_SECONDS } from "./config";

const VERSION = "v1";

interface StatePayload {
  n: string;
  exp: number;
}

function sign(secret: string, body: string): string {
  return createHmac("sha256", secret).update(`${VERSION}.${body}`).digest("base64url");
}

export function createOAuthState(secret: string, now = Date.now()): string {
  const payload: StatePayload = {
    n: randomBytes(24).toString("base64url"),
    exp: Math.floor(now / 1000) + HIDRIVE_STATE_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${VERSION}.${body}.${sign(secret, body)}`;
}

export function verifyOAuthState(secret: string, state: string, now = Date.now()): boolean {
  const parts = state.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return false;
  const [, body, signature] = parts;
  if (!body || !signature) return false;

  let expected: Buffer;
  let actual: Buffer;
  try {
    expected = Buffer.from(sign(secret, body), "base64url");
    actual = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;

  let payload: StatePayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as StatePayload;
  } catch {
    return false;
  }
  if (typeof payload.n !== "string" || payload.n.length < 16) return false;
  if (typeof payload.exp !== "number" || payload.exp <= Math.floor(now / 1000)) return false;
  return true;
}

export function stateCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: HIDRIVE_STATE_TTL_SECONDS,
  };
}
