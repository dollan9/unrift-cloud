import { createHmac, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_SECONDS = 30;
const DIGITS = 6;

export function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, "");
  if (!clean) throw new Error("Empty base32 value");
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

export function isValidTotpSecret(secret: string): boolean {
  try {
    return decodeBase32(secret).length >= 10;
  } catch {
    return false;
  }
}

function hotp(secret: Buffer, counter: number): string {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buffer.writeUInt32BE(counter % 0x100000000, 4);
  const digest = createHmac("sha1", secret).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

export function generateTotp(secret: string, atMs = Date.now()): string {
  const key = decodeBase32(secret);
  return hotp(key, Math.floor(atMs / 1000 / PERIOD_SECONDS));
}

export function totpStep(atMs = Date.now()): number {
  return Math.floor(atMs / 1000 / PERIOD_SECONDS);
}

export interface TotpResult {
  valid: boolean;
  step: number | null;
  delta: number | null;
}

export function verifyTotp(
  secret: string,
  code: string,
  options: { window?: number; atMs?: number } = {},
): TotpResult {
  const normalized = String(code ?? "").replace(/[\s-]/g, "");
  if (!/^\d{6}$/.test(normalized)) return { valid: false, step: null, delta: null };
  const window = options.window ?? 1;
  const atMs = options.atMs ?? Date.now();
  let key: Buffer;
  try {
    key = decodeBase32(secret);
  } catch {
    return { valid: false, step: null, delta: null };
  }
  const current = Math.floor(atMs / 1000 / PERIOD_SECONDS);
  for (let delta = -window; delta <= window; delta += 1) {
    const step = current + delta;
    if (step < 0) continue;
    const expected = hotp(key, step);
    if (
      expected.length === normalized.length &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))
    ) {
      return { valid: true, step, delta };
    }
  }
  return { valid: false, step: null, delta: null };
}

export function totpUri(secret: string, account: string): string {
  const label = encodeURIComponent(`Unrift Cloud:${account}`);
  const params = new URLSearchParams({
    secret: secret.toUpperCase(),
    issuer: "Unrift",
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
