import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH } from "@/app/api/settings/policy/route";
import { getAdapter, resetAdapterForTests } from "@/lib/adapter";
import { parseLimit } from "@/lib/api/params";
import { safeNextPath } from "@/lib/auth/http";

function policyRequest(body: unknown) {
  return new Request("http://localhost/api/settings/policy", {
    method: "PATCH",
    headers: {
      origin: "http://localhost",
      "x-forwarded-host": "localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("policy validation", () => {
  beforeAll(() => {
    process.env.UNRIFT_ADAPTER = "mock";
    resetAdapterForTests();
  });

  afterAll(() => {
    resetAdapterForTests();
    delete process.env.UNRIFT_ADAPTER;
  });

  it("rejects non-numeric and out-of-range fields without mutating the policy", async () => {
    const before = await getAdapter().getPolicy();
    for (const body of [
      { version: before.version, retentionDays: "abc" },
      { version: before.version, retentionDays: 0 },
      { version: before.version, keepLast: 366 },
      { version: before.version, alertThresholdPct: 100 },
      { version: before.version, frequency: "sometimes" },
      { version: 1.5 },
    ]) {
      const response = await PATCH(policyRequest(body));
      expect(response.status).toBe(400);
    }
    await expect(getAdapter().getPolicy()).resolves.toEqual(before);
  });

  it("accepts a partial update and preserves untouched fields", async () => {
    const before = await getAdapter().getPolicy();
    const response = await PATCH(
      policyRequest({ version: before.version, keepLast: 20 }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { policy: typeof before };
    expect(payload.policy.keepLast).toBe(20);
    expect(payload.policy.retentionDays).toBe(before.retentionDays);
    expect(payload.policy.version).toBe(before.version + 1);
  });
});

describe("parseLimit", () => {
  it("falls back for missing, empty, fractional and non-numeric values", () => {
    expect(parseLimit(null, 25, 100)).toBe(25);
    expect(parseLimit("", 25, 100)).toBe(25);
    expect(parseLimit("abc", 25, 100)).toBe(25);
    expect(parseLimit("2.5", 25, 100)).toBe(25);
    expect(parseLimit("0", 25, 100)).toBe(25);
    expect(parseLimit("-5", 25, 100)).toBe(25);
  });

  it("caps valid values", () => {
    expect(parseLimit("10", 25, 100)).toBe(10);
    expect(parseLimit("500", 25, 100)).toBe(100);
    expect(parseLimit(" 12 ", 25, 100)).toBe(12);
  });
});

describe("safeNextPath", () => {
  it("accepts same-origin panel paths", () => {
    expect(safeNextPath("/storage")).toBe("/storage");
    expect(safeNextPath("/storage?path=%2FMedia#top")).toBe("/storage?path=%2FMedia#top");
  });

  it("rejects protocol-relative, backslash and encoded backslash redirects", () => {
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath("/%5Cevil.example")).toBe("/");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("/x\u0000y")).toBe("/");
  });

  it("avoids a login loop and empty values", () => {
    expect(safeNextPath("/login")).toBe("/");
    expect(safeNextPath("/login?next=/storage")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("")).toBe("/");
  });
});
