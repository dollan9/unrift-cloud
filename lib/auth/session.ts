import {
  base64UrlToBytes,
  bytesToBase64Url,
  fromUtf8,
  utf8,
} from "./base64url";

export const SESSION_COOKIE = "unrift_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const TOKEN_VERSION = "v1";

export interface SessionPayload {
  /** Session identifier, random per sign-in. */
  sid: string;
  /** Issued at, seconds since epoch. */
  iat: number;
  /** Expires at, seconds since epoch. */
  exp: number;
}

let cachedKey: { secret: string; key: CryptoKey } | null = null;

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (cachedKey?.secret === secret) return cachedKey.key;
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  cachedKey = { secret, key };
  return key;
}

function encodePayload(payload: SessionPayload): string {
  return bytesToBase64Url(utf8(JSON.stringify(payload)));
}

export async function signSession(
  secret: string,
  payload: SessionPayload,
): Promise<string> {
  const key = await hmacKey(secret);
  const body = encodePayload(payload);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    utf8(`${TOKEN_VERSION}.${body}`),
  );
  return `${TOKEN_VERSION}.${body}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

export async function createSession(
  secret: string,
  ttlSeconds = SESSION_TTL_SECONDS,
  now = Date.now(),
): Promise<{ token: string; payload: SessionPayload }> {
  const iat = Math.floor(now / 1000);
  const sidBytes = new Uint8Array(16);
  crypto.getRandomValues(sidBytes);
  const payload: SessionPayload = {
    sid: bytesToBase64Url(sidBytes),
    iat,
    exp: iat + ttlSeconds,
  };
  return { token: await signSession(secret, payload), payload };
}

export async function verifySession(
  secret: string,
  token: string | undefined | null,
  now = Date.now(),
): Promise<SessionPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;
  const [, body, signature] = parts;
  if (!body || !signature) return null;

  let signatureBytes: Uint8Array<ArrayBuffer>;
  let payload: SessionPayload;
  try {
    signatureBytes = base64UrlToBytes(signature);
  } catch {
    return null;
  }

  const key = await hmacKey(secret);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    utf8(`${TOKEN_VERSION}.${body}`),
  );
  if (!valid) return null;

  try {
    payload = JSON.parse(fromUtf8(base64UrlToBytes(body))) as SessionPayload;
  } catch {
    return null;
  }

  if (
    typeof payload?.sid !== "string" ||
    payload.sid.length < 8 ||
    typeof payload.iat !== "number" ||
    typeof payload.exp !== "number"
  ) {
    return null;
  }

  const nowSeconds = Math.floor(now / 1000);
  if (payload.exp <= nowSeconds) return null;
  if (payload.iat > nowSeconds + 60) return null;
  return payload;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}
