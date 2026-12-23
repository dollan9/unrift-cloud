import {
  base64UrlToBytes,
  bytesToBase64Url,
  fromUtf8,
  utf8,
} from "@/lib/auth/base64url";

/**
 * Isolated short-lived cookie for authenticated autonomous agent browser sessions.
 * Strictly separate from the human owner `unrift_session` cookie so an agent can
 * NEVER obtain owner privileges or impersonate the human account.
 */
export const AGENT_SESSION_COOKIE = "unrift_agent_session";
export const AGENT_SESSION_TTL_SECONDS = 60 * 60; // 1 hour default
const AGENT_TOKEN_VERSION = "ag1";

export interface AgentSessionPayload {
  kind: "agent";
  sid: string;
  agentId: string;
  connectionId: string | null;
  iat: number;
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

export async function createAgentSessionToken(
  secret: string,
  input: { sid: string; agentId: string; connectionId: string | null; ttlSeconds?: number },
  now = Date.now(),
): Promise<{ token: string; payload: AgentSessionPayload; expiresAt: string }> {
  const ttl = Math.min(4 * 3600, Math.max(300, input.ttlSeconds ?? AGENT_SESSION_TTL_SECONDS));
  const iat = Math.floor(now / 1000);
  const exp = iat + ttl;
  const payload: AgentSessionPayload = {
    kind: "agent",
    sid: input.sid,
    agentId: input.agentId,
    connectionId: input.connectionId,
    iat,
    exp,
  };
  const key = await hmacKey(secret);
  const body = bytesToBase64Url(utf8(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", key, utf8(`${AGENT_TOKEN_VERSION}.${body}`));
  const token = `${AGENT_TOKEN_VERSION}.${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
  return { token, payload, expiresAt: new Date(exp * 1000).toISOString() };
}

export async function verifyAgentSessionToken(
  secret: string,
  token: string | undefined | null,
  now = Date.now(),
): Promise<AgentSessionPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== AGENT_TOKEN_VERSION) return null;
  const [, body, signature] = parts;
  if (!body || !signature) return null;

  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = base64UrlToBytes(signature);
  } catch {
    return null;
  }

  const key = await hmacKey(secret);
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    utf8(`${AGENT_TOKEN_VERSION}.${body}`),
  );
  if (!ok) return null;

  let payload: AgentSessionPayload;
  try {
    payload = JSON.parse(fromUtf8(base64UrlToBytes(body))) as AgentSessionPayload;
  } catch {
    return null;
  }

  if (
    payload?.kind !== "agent" ||
    typeof payload.sid !== "string" ||
    typeof payload.agentId !== "string" ||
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

export function agentSessionCookieOptions(maxAge = AGENT_SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
