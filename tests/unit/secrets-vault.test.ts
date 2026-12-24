import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionMock = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/auth/current", () => ({
  getCurrentSession: async () => sessionMock.current,
}));

import { requireOwnerSession } from "@/lib/secrets/guard";
import {
  decryptSecretValue,
  encryptSecretValue,
  validateSecretInput,
} from "@/lib/secrets/store";

describe("secrets vault crypto", () => {
  it("round-trips a value through the encrypted envelope", () => {
    const envelope = encryptSecretValue("ws_default", "sec_test1", "ghp_example_token_value");
    expect(envelope).not.toContain("ghp_example_token_value");
    expect(decryptSecretValue("ws_default", "sec_test1", envelope)).toBe(
      "ghp_example_token_value",
    );
  });

  it("binds ciphertext to workspace + secret id via AAD", () => {
    const envelope = encryptSecretValue("ws_default", "sec_test1", "value");
    expect(() => decryptSecretValue("ws_default", "sec_other", envelope)).toThrow();
    expect(() => decryptSecretValue("ws_other", "sec_test1", envelope)).toThrow();
  });

  it("produces a different envelope for the same value (random IV)", () => {
    const a = encryptSecretValue("ws_default", "sec_test1", "same");
    const b = encryptSecretValue("ws_default", "sec_test1", "same");
    expect(a).not.toBe(b);
  });
});

describe("secrets vault validation", () => {
  it("accepts a full create payload with endpoint", () => {
    const input = validateSecretInput(
      {
        name: "  Unlimited API  ",
        kind: "api_key",
        value: "sk-example",
        endpoint: "https://api.example.com/v1",
        notes: "unlimited",
        expiresAt: "2027-01-01",
      },
      { requireValue: true },
    );
    expect(input.name).toBe("Unlimited API");
    expect(input.endpoint).toBe("https://api.example.com/v1");
    expect(input.expiresAt).toBe(new Date("2027-01-01").toISOString());
  });

  it("requires name and (on create) value", () => {
    expect(() => validateSecretInput({ value: "x" }, { requireValue: true })).toThrow(/name/);
    expect(() => validateSecretInput({ name: "x" }, { requireValue: true })).toThrow(/value/);
    expect(validateSecretInput({ name: "x" }, { requireValue: false }).value).toBeUndefined();
  });

  it("rejects unknown kinds and non-http(s) endpoints", () => {
    expect(() =>
      validateSecretInput({ name: "x", value: "v", kind: "ssh" }, { requireValue: true }),
    ).toThrow(/kind/);
    expect(() =>
      validateSecretInput(
        { name: "x", value: "v", endpoint: "ftp://example.com" },
        { requireValue: true },
      ),
    ).toThrow(/endpoint/);
    expect(() =>
      validateSecretInput({ name: "x", value: "v", endpoint: "not a url" }, { requireValue: true }),
    ).toThrow(/endpoint/);
  });

  it("rejects credentials embedded in the endpoint URL", () => {
    expect(() =>
      validateSecretInput(
        { name: "x", value: "v", endpoint: "https://user:pass@api.example.com" },
        { requireValue: true },
      ),
    ).toThrow(/credentials/);
  });

  it("enforces length limits without echoing the value", () => {
    const longValue = "s".repeat(8193);
    try {
      validateSecretInput({ name: "x", value: longValue }, { requireValue: true });
      expect.unreachable();
    } catch (error) {
      expect(error instanceof Error ? error.message : "").not.toContain(longValue);
      expect(error instanceof Error ? error.message : "").toMatch(/too long/);
    }
    expect(() =>
      validateSecretInput({ name: "n".repeat(121), value: "v" }, { requireValue: true }),
    ).toThrow(/too long/);
  });

  it("rejects invalid expiry dates and normalizes empty optionals to null", () => {
    expect(() =>
      validateSecretInput(
        { name: "x", value: "v", expiresAt: "not-a-date" },
        { requireValue: true },
      ),
    ).toThrow(/expiresAt/);
    const input = validateSecretInput(
      { name: "x", value: "v", endpoint: "  ", notes: "" },
      { requireValue: true },
    );
    expect(input.endpoint).toBeNull();
    expect(input.notes).toBeNull();
    expect(input.kind).toBe("api_key");
  });
});

describe("secrets vault session-only guard", () => {
  beforeEach(() => {
    sessionMock.current = null;
  });

  it("rejects agent/gateway bearer tokens outright, even with a session", async () => {
    sessionMock.current = { payload: {}, sessionSecret: "test" };
    const request = new Request("https://unrift-cloud.vercel.app/api/secrets", {
      headers: { Authorization: "Bearer uc_agent_token" },
    });
    const blocked = await requireOwnerSession(request);
    expect(blocked?.status).toBe(403);
  });

  it("rejects requests without an owner session (e.g. agent browser session)", async () => {
    const request = new Request("https://unrift-cloud.vercel.app/api/secrets");
    const blocked = await requireOwnerSession(request);
    expect(blocked?.status).toBe(401);
  });

  it("allows the owner's session", async () => {
    sessionMock.current = { payload: {}, sessionSecret: "test" };
    const request = new Request("https://unrift-cloud.vercel.app/api/secrets");
    expect(await requireOwnerSession(request)).toBeNull();
  });
});
