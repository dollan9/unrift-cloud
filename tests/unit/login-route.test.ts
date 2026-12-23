import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/auth/login/route";
import { getAuthConfig } from "@/lib/auth/config";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { generateTotp } from "@/lib/auth/totp";

const TEST_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const TEST_SESSION_SECRET = "0123456789abcdef0123456789abcdef";

function makeRequest(body: unknown, ip = "198.51.100.42"): Request {
  return new Request("https://unrift-cloud.vercel.app/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "unrift-cloud.vercel.app",
      Origin: "https://unrift-cloud.vercel.app",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

describe("TOTP-only login", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.AUTH_PASSWORD_HASH;
    process.env.AUTH_TOTP_SECRET = TEST_TOTP_SECRET;
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete (globalThis as { __unriftTotpSteps?: Map<string, number> }).__unriftTotpSteps;
    delete (globalThis as { __unriftRateLimit?: Map<string, unknown> }).__unriftRateLimit;
  });

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it("loads auth config without requiring AUTH_PASSWORD_HASH", () => {
    const config = getAuthConfig();
    expect(config).not.toBeNull();
    expect(config?.totpSecret).toBe(TEST_TOTP_SECRET);
  });

  it("signs in with only a valid 6-digit TOTP code and rejects replay", async () => {
    const code = generateTotp(TEST_TOTP_SECRET);
    const res = await POST(makeRequest({ code }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${SESSION_COOKIE}=`);

    const replay = await POST(makeRequest({ code }));
    expect(replay.status).toBe(401);
  });

  it("rejects an invalid 6-digit code", async () => {
    const res = await POST(makeRequest({ code: "000000" }, "198.51.100.43"));
    expect(res.status).toBe(401);
  });

  it("rejects missing code with 400", async () => {
    const res = await POST(makeRequest({}, "198.51.100.44"));
    expect(res.status).toBe(400);
  });
});
