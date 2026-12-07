import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createSession, signSession, verifySession } from "@/lib/auth/session";

describe("password hashing", () => {
  it("produces a scrypt record and verifies the right password", () => {
    const stored = hashPassword("correct horse battery staple");
    expect(stored.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(stored.split("$")).toHaveLength(6);
    expect(verifyPassword("correct horse battery staple", stored)).toBe(true);
    expect(verifyPassword("correct horse battery stapl", stored)).toBe(false);
    expect(verifyPassword("", stored)).toBe(false);
  });

  it("salts each hash even for identical passwords", () => {
    const a = hashPassword("same-password");
    const b = hashPassword("same-password");
    expect(a).not.toBe(b);
    expect(verifyPassword("same-password", a)).toBe(true);
    expect(verifyPassword("same-password", b)).toBe(true);
  });

  it("rejects malformed records and out-of-bounds parameters", () => {
    expect(verifyPassword("x", "plaintext")).toBe(false);
    expect(verifyPassword("x", "scrypt$16384$8$1$onlyfour")).toBe(false);
    expect(verifyPassword("x", "scrypt$1024$8$1$c2FsdA$aGFzaA")).toBe(false);
  });
});

describe("session tokens", () => {
  const secret = "test-session-secret-that-is-at-least-32-bytes";

  it("signs and verifies a session", async () => {
    const now = 1_700_000_000_000;
    const { token, payload } = await createSession(secret, 3600, now);
    const verified = await verifySession(secret, token, now + 1000);
    expect(verified).toEqual(payload);
  });

  it("rejects a tampered payload", async () => {
    const { token } = await createSession(secret, 3600, 1_700_000_000_000);
    const [version, body, signature] = token.split(".");
    const decoded = JSON.parse(
      Buffer.from(body!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
    ) as { sid: string; iat: number; exp: number };
    decoded.exp += 9999;
    const forgedBody = Buffer.from(JSON.stringify(decoded)).toString("base64url");
    const forged = `${version}.${forgedBody}.${signature}`;
    expect(await verifySession(secret, forged)).toBeNull();
  });

  it("rejects an expired token and a wrong secret", async () => {
    const { token } = await createSession(secret, 60, 1_700_000_000_000);
    expect(await verifySession(secret, token, 1_700_000_100_000)).toBeNull();
    expect(
      await verifySession("another-secret-that-is-at-least-32-bytes", token, 1_700_000_001_000),
    ).toBeNull();
  });

  it("rejects malformed tokens", async () => {
    expect(await verifySession(secret, undefined)).toBeNull();
    expect(await verifySession(secret, "")).toBeNull();
    expect(await verifySession(secret, "v1.only-two")).toBeNull();
    expect(await verifySession(secret, "v2.a.b")).toBeNull();
  });

  it("rejects a future issued-at timestamp", async () => {
    const now = 1_700_000_000_000;
    const token = await signSession(secret, {
      sid: "0123456789abcdef",
      iat: Math.floor(now / 1000) + 300,
      exp: Math.floor(now / 1000) + 3600,
    });
    expect(await verifySession(secret, token, now)).toBeNull();
  });
});
