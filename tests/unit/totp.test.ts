import { describe, expect, it } from "vitest";
import {
  decodeBase32,
  generateTotp,
  isValidTotpSecret,
  totpStep,
  totpUri,
  verifyTotp,
} from "@/lib/auth/totp";
import { base64UrlToBytes, bytesToBase64Url, utf8 } from "@/lib/auth/base64url";

// RFC 6238 SHA-1 test secret: "12345678901234567890".
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 vectors (6-digit truncation)", () => {
    const vectors: [number, string][] = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
    ];
    for (const [seconds, expected] of vectors) {
      expect(generateTotp(RFC_SECRET, seconds * 1000)).toBe(expected);
    }
  });

  it("accepts codes inside the window and rejects codes outside it", () => {
    const at = 1_700_000_000_000;
    const code = generateTotp(RFC_SECRET, at);
    expect(verifyTotp(RFC_SECRET, code, { atMs: at }).valid).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, { atMs: at + 30_000 }).valid).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, { atMs: at + 90_000 }).valid).toBe(false);
    expect(verifyTotp(RFC_SECRET, "000000", { atMs: at }).valid).toBe(false);
    expect(verifyTotp(RFC_SECRET, "abc", { atMs: at }).valid).toBe(false);
  });

  it("normalizes spaces and hyphens in submitted codes", () => {
    const at = 1_700_000_000_000;
    const code = generateTotp(RFC_SECRET, at);
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
    expect(verifyTotp(RFC_SECRET, spaced, { atMs: at }).valid).toBe(true);
  });

  it("returns the current step and a stable otpauth URI", () => {
    expect(totpStep(1_700_000_000_000)).toBe(Math.floor(1_700_000_000 / 30));
    const uri = totpUri(RFC_SECRET, "owner@unrift.local");
    expect(uri).toContain("otpauth://totp/");
    expect(uri).toContain("issuer=Unrift");
    expect(uri).toContain(`secret=${RFC_SECRET}`);
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });

  it("decodes base32 and validates secrets", () => {
    expect(decodeBase32(RFC_SECRET).toString("utf8")).toBe("12345678901234567890");
    expect(isValidTotpSecret(RFC_SECRET)).toBe(true);
    expect(isValidTotpSecret("not-base32!")).toBe(false);
    expect(isValidTotpSecret("")).toBe(false);
  });
});

describe("base64url", () => {
  it("round-trips arbitrary UTF-8 without padding", () => {
    const input = "Unrift · räven raskar över isen";
    const encoded = bytesToBase64Url(utf8(input));
    expect(encoded).not.toContain("=");
    expect(encoded).not.toContain("+");
    expect(encoded).not.toContain("/");
    expect(new TextDecoder().decode(base64UrlToBytes(encoded))).toBe(input);
  });
});
