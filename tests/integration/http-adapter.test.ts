import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpAdapter } from "@/lib/adapter/http/http-adapter";
import { createMockServer, type MockServer } from "@/tests/mock-server";
import { dateKeyInZone } from "@/lib/format/time";

let server: MockServer;
let adapter: HttpAdapter;

beforeEach(async () => {
  server = await createMockServer({ abortDownloadOnce: true });
  adapter = new HttpAdapter({
    baseUrl: server.url,
    token: server.token,
    apiVersion: "v1",
    timeoutMs: 5000,
  });
});

afterEach(async () => {
  await server.close();
});

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

describe("HTTP adapter against the mock Unrift backend", () => {
  it("performs the handshake and reports live health", async () => {
    const health = await adapter.health();
    expect(health.status).toBe("connected");
    expect(health.mode).toBe("live");
    expect(health.protocolVersion).toBe("1.0");
    expect(health.endpointLabel).toBe(new URL(server.url).host);
    expect(health.capabilities.storage).toBe(true);
    const healthRequest = server.requests.find((request) => request.path?.startsWith("/api/v1/health"));
    expect(healthRequest?.headers.authorization).toBe(`Bearer ${server.token}`);
    expect(healthRequest?.headers["x-unrift-protocol"]).toBe("1.0");
  });

  it("fetches a dated overview", async () => {
    const date = dateKeyInZone(new Date(), "Europe/Stockholm");
    const overview = await adapter.getOverview(date);
    expect(overview.date).toBe(date);
    expect(overview.metrics.projects).toBeGreaterThan(0);
    expect(overview.activity.verified.length + overview.activity.unverified.length).toBeGreaterThan(0);
  });

  it("pages through directory listings via cursor", async () => {
    const first = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      limit: 4,
    });
    expect(first.entries).toHaveLength(4);
    expect(first.nextCursor).toBeTruthy();
    const second = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      cursor: first.nextCursor,
      limit: 4,
    });
    const overlap = first.entries.some((entry) =>
      second.entries.some((candidate) => candidate.path === entry.path),
    );
    expect(overlap).toBe(false);
  });

  it("sends sort and direction as query parameters", async () => {
    const listing = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      sort: "size",
      direction: "desc",
      limit: 3,
    });
    const sizes = listing.entries.map((entry) => entry.bytes ?? 0);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);

    const backups = await adapter.listBackups({ sort: "size", direction: "desc", limit: 3 });
    const backupSizes = backups.items.map((backup) => backup.bytes);
    expect([...backupSizes].sort((a, b) => b - a)).toEqual(backupSizes);
  });

  it("resumes a download after a connection drop and verifies the checksum", async () => {
    const listing = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      limit: 1,
    });
    const entry = listing.entries[0]!;
    const handle = await adapter.download({ path: entry.path });
    const bytes = await readAll(handle.stream);
    expect(bytes.length).toBe(handle.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(handle.checksum);

    const ranged = server.requests.filter(
      (request) => request.path?.includes("/storage/download") && request.headers.range,
    );
    expect(ranged.length).toBeGreaterThan(0);
  });

  it("starts an idempotent integrity check", async () => {
    const first = await adapter.startIntegrityCheck();
    expect(first.kind).toBe("integrity");
    expect(first.status).not.toBe("completed");

    const response = await fetch(`${server.url}/api/v1/integrity-checks`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${server.token}`,
        "X-Unrift-Protocol": "1.0",
        "Idempotency-Key": "same-key",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(202);
    const created = (await response.json()) as { id: string };
    const repeated = await fetch(`${server.url}/api/v1/integrity-checks`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${server.token}`,
        "X-Unrift-Protocol": "1.0",
        "Idempotency-Key": "same-key",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(repeated.status).toBe(200);
    const repeatedJob = (await repeated.json()) as { id: string };
    expect(repeatedJob.id).toBe(created.id);
  });

  it("detects policy conflicts with If-Match", async () => {
    const policy = await adapter.getPolicy();
    const updated = await adapter.updatePolicy({
      version: policy.version,
      frequency: "weekly",
      alertThresholdPct: 90,
    });
    expect(updated.version).toBe(policy.version + 1);
    expect(updated.frequency).toBe("weekly");
    expect(updated.alertThresholdPct).toBe(90);

    await expect(
      adapter.updatePolicy({ version: policy.version, retentionDays: 14 }),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
  });

  it("lists and revokes devices", async () => {
    const devices = await adapter.listDevices();
    expect(devices.length).toBe(3);
    const revoked = await adapter.revokeDevice(devices[0]!.id);
    expect(revoked.status).toBe("revoked");
    const after = await adapter.listDevices();
    expect(after.filter((device) => device.status === "revoked").length).toBe(1);
  });

  it("creates and cancels a pairing session", async () => {
    const pairing = await adapter.startPairing();
    expect(pairing.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(pairing.status).toBe("waiting");
    const fetched = await adapter.getPairing(pairing.id);
    expect(fetched.id).toBe(pairing.id);
    const cancelled = await adapter.cancelPairing(pairing.id);
    expect(cancelled.status).toBe("cancelled");
  });

  it("rejects requests with a wrong token", async () => {
    const rogue = new HttpAdapter({
      baseUrl: server.url,
      token: "wrong-token",
      apiVersion: "v1",
      timeoutMs: 2000,
    });
    await expect(rogue.getStorageSummary()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
    const health = await rogue.health();
    expect(health.status).toBe("disconnected");
  });

  it("subscribes to the SSE event stream", async () => {
    const controller = new AbortController();
    const events: { type: string }[] = [];
    for await (const event of adapter.subscribe(null, controller.signal)) {
      events.push(event);
      controller.abort();
      break;
    }
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe("connection");
    controller.abort();
  });
});
