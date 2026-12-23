import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as verifyPost } from "@/app/api/auth/signup/verify/route";
import { generateTotp } from "@/lib/auth/totp";

function makeRequest(path: string, body: unknown, ip = "198.51.100.60"): Request {
  return new Request(`https://unrift-cloud.vercel.app${path}`, {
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

describe("authenticator signup flow", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";
    delete (globalThis as { __unriftRateLimit?: Map<string, unknown> }).__unriftRateLimit;
  });

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it("generates a QR code and verifies the matching 6-digit TOTP code", async () => {
    const startRes = await signupPost(
      makeRequest("/api/auth/signup", { name: "Owner", email: "owner@unrift.local" }),
    );
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as {
      qrDataUrl: string;
      secret: string;
      setupToken: string;
    };
    expect(startBody.qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(startBody.secret.length).toBeGreaterThanOrEqual(16);

    const badRes = await verifyPost(
      makeRequest("/api/auth/signup/verify", {
        setupToken: startBody.setupToken,
        code: "000000",
      }),
    );
    expect(badRes.status).toBe(401);

    const code = generateTotp(startBody.secret);
    const okRes = await verifyPost(
      makeRequest("/api/auth/signup/verify", {
        setupToken: startBody.setupToken,
        code,
      }),
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { ok: boolean; secret: string };
    expect(okBody.ok).toBe(true);
    expect(okBody.secret).toBe(startBody.secret);
  });

  it("rejects invalid email or missing name", async () => {
    const res = await signupPost(
      makeRequest("/api/auth/signup", { name: "", email: "not-an-email" }, "198.51.100.61"),
    );
    expect(res.status).toBe(400);
  });
});
