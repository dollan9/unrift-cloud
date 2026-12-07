import { describe, expect, it } from "vitest";
import { HttpClient } from "@/lib/adapter/http/client";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function clientWith(fetchImpl: typeof fetch, sleeps: number[] = []) {
  return new HttpClient({
    baseUrl: "https://unrift.test",
    token: "secret-token",
    apiVersion: "v1",
    timeoutMs: 1000,
    fetchImpl,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
    randomImpl: () => 0,
  });
}

describe("HTTP client", () => {
  it("requires https except for loopback development", () => {
    const options = { token: "t", fetchImpl: (async () => jsonResponse({})) as typeof fetch };
    expect(() => new HttpClient({ ...options, baseUrl: "http://unrift.example" })).toThrow(
      /https/,
    );
    expect(
      () => new HttpClient({ ...options, baseUrl: "http://127.0.0.1:4010" }),
    ).not.toThrow();
    expect(
      () => new HttpClient({ ...options, baseUrl: "https://unrift.example" }),
    ).not.toThrow();
  });

  it("builds versioned URLs and sends auth + protocol headers", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = clientWith((async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return jsonResponse({ ok: true });
    }) as typeof fetch);

    const result = await client.json<{ ok: boolean }>("/overview?date=2026-12-07");
    expect(result.ok).toBe(true);
    expect(calls[0]!.url).toBe("https://unrift.test/api/v1/overview?date=2026-12-07");
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("authorization")).toBe("Bearer secret-token");
    expect(headers.get("x-unrift-protocol")).toBe("1.0");
  });

  it("retries retryable statuses with exponential backoff", async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const client = clientWith((async () => {
      attempts += 1;
      return attempts < 3 ? jsonResponse({ error: "busy" }, 503) : jsonResponse({ ok: true });
    }) as typeof fetch, sleeps);

    const result = await client.json<{ ok: boolean }>("/health");
    expect(result.ok).toBe(true);
    expect(attempts).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).toBeGreaterThanOrEqual(250);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]!);
  });

  it("honours Retry-After before retrying", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const client = clientWith((async () => {
      attempts += 1;
      return attempts === 1
        ? jsonResponse({ error: "slow down" }, 429, { "Retry-After": "2" })
        : jsonResponse({ ok: true });
    }) as typeof fetch, sleeps);

    await client.json("/health");
    expect(sleeps).toEqual([2000]);
  });

  it("does not retry client errors and maps them to adapter codes", async () => {
    let attempts = 0;
    const client = clientWith((async () => {
      attempts += 1;
      return jsonResponse({ error: "Invalid API token", code: "UNAUTHORIZED" }, 401);
    }) as typeof fetch);

    await expect(client.json("/health")).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
    expect(attempts).toBe(1);
  });

  it("sends Idempotency-Key and If-Match when requested", async () => {
    let captured: Headers | null = null;
    const client = clientWith((async (_url, init) => {
      captured = new Headers(init?.headers);
      return jsonResponse({ ok: true });
    }) as typeof fetch);

    await client.json("/backup-policy", { method: "PATCH", body: "{}" }, {
      idempotencyKey: "idem-1",
      ifMatch: '"3"',
    });
    expect(captured!.get("idempotency-key")).toBe("idem-1");
    expect(captured!.get("if-match")).toBe('"3"');
  });

  it("rejects a malformed JSON response as a protocol error", async () => {
    const client = clientWith((async () =>
      new Response("not json", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch);

    await expect(client.json("/health")).rejects.toMatchObject({ code: "PROTOCOL" });
  });

  it("aborts after the configured timeout", async () => {
    const client = new HttpClient({
      baseUrl: "https://unrift.test",
      token: "t",
      timeoutMs: 20,
      fetchImpl: ((_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        })) as typeof fetch,
      sleepImpl: async () => {},
    });

    await expect(client.json("/health", {}, { retries: 0 })).rejects.toMatchObject({
      code: "UNAVAILABLE",
      status: 503,
    });
  });
});
