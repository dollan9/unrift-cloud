import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SETUP_TTL_MS = 15 * 60 * 1000;

const globalKey = globalThis as typeof globalThis & {
  __unriftSignupFallbackKey?: string;
};

function signingKey(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (!globalKey.__unriftSignupFallbackKey) {
    globalKey.__unriftSignupFallbackKey = randomBytes(32).toString("hex");
  }
  return globalKey.__unriftSignupFallbackKey;
}

export function generateTotpSecret(): string {
  const bytes = randomBytes(20);
  let bits = 0;
  let value = 0;
  let secret = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      secret += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) secret += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return secret;
}

export interface SignupPayload {
  name: string;
  email: string;
  secret: string;
  exp: number;
}

export function signSignupToken(
  payload: Omit<SignupPayload, "exp">,
  now = Date.now(),
): string {
  const full: SignupPayload = { ...payload, exp: now + SETUP_TTL_MS };
  const body = Buffer.from(JSON.stringify(full)).toString("base64url");
  const sig = createHmac("sha256", signingKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySignupToken(
  token: string,
  now = Date.now(),
): SignupPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expected = createHmac("sha256", signingKey()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Partial<SignupPayload>;
    if (
      typeof parsed.name !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.secret !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp <= now) return null;
    return parsed as SignupPayload;
  } catch {
    return null;
  }
}
