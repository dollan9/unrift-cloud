import { describe, expect, it } from "vitest";
import { acceptTotpStep, consumeRateLimit, resetRateLimit } from "@/lib/auth/rate-limit";

describe("rate limiting", () => {
  it("allows up to the limit and then blocks until the window resets", () => {
    const key = `test-${Math.random()}`;
    const now = 1_700_000_000_000;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect(consumeRateLimit(key, 6, 60_000, now).allowed).toBe(true);
    }
    const blocked = consumeRateLimit(key, 6, 60_000, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(60);
    expect(consumeRateLimit(key, 6, 60_000, now + 61_000).allowed).toBe(true);
    resetRateLimit(key);
  });

  it("tracks separate keys independently", () => {
    const a = `a-${Math.random()}`;
    const b = `b-${Math.random()}`;
    const now = 1_700_000_000_000;
    for (let attempt = 0; attempt < 6; attempt += 1) consumeRateLimit(a, 6, 60_000, now);
    expect(consumeRateLimit(a, 6, 60_000, now).allowed).toBe(false);
    expect(consumeRateLimit(b, 6, 60_000, now).allowed).toBe(true);
    resetRateLimit(a);
    resetRateLimit(b);
  });
});

describe("TOTP replay protection", () => {
  it("accepts a step once per subject and rejects reuse", () => {
    const subject = `owner-${Math.random()}`;
    const step = 58_000_000;
    expect(acceptTotpStep(subject, step)).toBe(true);
    expect(acceptTotpStep(subject, step)).toBe(false);
    expect(acceptTotpStep(subject, step + 1)).toBe(true);
    expect(acceptTotpStep(subject, step)).toBe(false);
  });

  it("allows a fresh subject to use the same step", () => {
    const step = 58_000_000;
    expect(acceptTotpStep(`first-${Math.random()}`, step)).toBe(true);
    expect(acceptTotpStep(`second-${Math.random()}`, step)).toBe(true);
  });
});
