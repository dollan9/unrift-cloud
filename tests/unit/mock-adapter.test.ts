import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockAdapter } from "@/lib/adapter/mock/mock-adapter";
import { MockStore, MOCK_TIMEZONE } from "@/lib/adapter/mock/store";
import { AdapterError } from "@/lib/adapter/types";
import { dateKeyInZone } from "@/lib/format/time";

function setup() {
  const now = new Date("2026-12-07T10:00:00.000Z");
  const store = new MockStore({ now });
  const adapter = new MockAdapter({ store });
  return { adapter, store, now };
}

async function streamBytes(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("mock adapter · overview and storage", () => {
  it("reports a connected mock health with full capabilities", async () => {
    const { adapter } = setup();
    const health = await adapter.health();
    expect(health.status).toBe("connected");
    expect(health.mode).toBe("mock");
    expect(health.protocolVersion).toBe("1.0");
    expect(Object.values(health.capabilities).every(Boolean)).toBe(true);
  });

  it("builds a dated overview with separated verified and unverified work", async () => {
    const { adapter, now } = setup();
    const today = dateKeyInZone(now, MOCK_TIMEZONE);
    const overview = await adapter.getOverview(today);
    expect(overview.date).toBe(today);
    expect(overview.timezone).toBe(MOCK_TIMEZONE);
    expect(overview.metrics.projects).toBeGreaterThan(0);
    expect(overview.projects.length).toBe(overview.metrics.projects);
    expect(overview.activity.verified.length).toBeGreaterThan(0);
    expect(overview.activity.unverified.length).toBeGreaterThan(0);
    expect(overview.knowledge.length).toBeGreaterThan(0);
    expect(overview.storage?.totalBytes).toBeGreaterThan(overview.storage?.usedBytes ?? 0);
    expect(overview.health.backup.status).toBeDefined();
  });

  it("summarises capacity and categories consistently", async () => {
    const { adapter } = setup();
    const summary = await adapter.getStorageSummary();
    const categoryBytes = summary.categories.reduce((sum, item) => sum + item.bytes, 0);
    const categoryFiles = summary.categories.reduce((sum, item) => sum + item.fileCount, 0);
    expect(categoryBytes).toBe(summary.usedBytes);
    expect(summary.usedBytes + summary.freeBytes).toBe(summary.totalBytes);
    expect(categoryFiles).toBeGreaterThan(100);
  });
});

describe("mock adapter · pagination and downloads", () => {
  it("paginates directory listings without duplicates", async () => {
    const { adapter } = setup();
    const first = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      limit: 3,
    });
    expect(first.entries).toHaveLength(3);
    expect(first.total).toBe(10);
    expect(first.nextCursor).toBeTruthy();

    const second = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      cursor: first.nextCursor,
      limit: 3,
    });
    expect(second.entries).toHaveLength(3);
    const firstPaths = new Set(first.entries.map((entry) => entry.path));
    expect(second.entries.some((entry) => firstPaths.has(entry.path))).toBe(false);

    const third = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      cursor: second.nextCursor,
      limit: 10,
    });
    expect(third.entries).toHaveLength(4);
    expect(third.nextCursor).toBeNull();
  });

  it("sorts directory entries by size and direction", async () => {
    const { adapter } = setup();
    const desc = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      limit: 10,
      sort: "size",
      direction: "desc",
    });
    const sizes = desc.entries.map((entry) => entry.bytes ?? 0);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);

    const asc = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      limit: 10,
      sort: "size",
      direction: "asc",
    });
    const ascSizes = asc.entries.map((entry) => entry.bytes ?? 0);
    expect([...ascSizes].sort((a, b) => a - b)).toEqual(ascSizes);
  });

  it("filters by search and rejects invalid cursors", async () => {
    const { adapter } = setup();
    const listing = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      search: "snapshot-10",
    });
    expect(listing.entries.length).toBeGreaterThan(0);
    expect(listing.entries.every((entry) => entry.name.includes("snapshot-10"))).toBe(true);
    await expect(
      adapter.listDirectory({ path: "/", cursor: "not-a-cursor" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("streams a download whose checksum matches the SHA-256 of its bytes", async () => {
    const { adapter } = setup();
    const listing = await adapter.listDirectory({
      path: "/Projects/Atlas Index/snapshots",
      limit: 1,
    });
    const entry = listing.entries[0]!;
    const handle = await adapter.download({ path: entry.path });
    const content = await streamBytes(handle.stream);
    expect(content.length).toBe(handle.bytes);
    expect(createHash("sha256").update(content).digest("hex")).toBe(handle.checksum);
  });
});

describe("mock adapter · backups, integrity and restore", () => {
  it("pages through backup history", async () => {
    const { adapter } = setup();
    const first = await adapter.listBackups({ limit: 4 });
    expect(first.items).toHaveLength(4);
    expect(first.total).toBe(9);
    expect(first.nextCursor).toBeTruthy();
    const second = await adapter.listBackups({ cursor: first.nextCursor, limit: 10 });
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
  });

  it("sorts backup history by size without losing pagination", async () => {
    const { adapter } = setup();
    const first = await adapter.listBackups({
      limit: 4,
      sort: "size",
      direction: "desc",
    });
    const second = await adapter.listBackups({
      cursor: first.nextCursor,
      limit: 10,
      sort: "size",
      direction: "desc",
    });
    const items = [...first.items, ...second.items];
    expect(items).toHaveLength(9);
    const sizes = items.map((backup) => backup.bytes);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);
  });

  it("runs an integrity check to completion and reports a finding", async () => {
    const { adapter } = setup();
    vi.useFakeTimers();
    const base = Date.now();
    vi.setSystemTime(base);
    const job = await adapter.startIntegrityCheck();
    expect(job.kind).toBe("integrity");
    vi.setSystemTime(base + 9_000);
    const finished = await adapter.getJob<{
      scanned: number;
      mismatches: number;
      findings: unknown[];
    }>(job.id);
    expect(finished.status).toBe("completed");
    expect(finished.progress).toBe(100);
    expect(finished.result?.scanned).toBeGreaterThan(0);
    expect(finished.result?.mismatches).toBe(1);
    expect(finished.result?.findings).toHaveLength(1);
  });

  it("previews a restore and treats a repeated idempotency key as the same job", async () => {
    const { adapter } = setup();
    const backups = await adapter.listBackups({ limit: 5 });
    const completed = backups.items.find((backup) => backup.status === "completed")!;
    const preview = await adapter.previewRestore(completed.id);
    expect(preview.backupId).toBe(completed.id);
    expect(preview.fileCount).toBeGreaterThan(0);
    expect(preview.sample.length).toBeGreaterThan(0);

    const key = "restore-key-1";
    const first = await adapter.startRestore({ backupId: completed.id, idempotencyKey: key });
    const second = await adapter.startRestore({ backupId: completed.id, idempotencyKey: key });
    expect(second.id).toBe(first.id);

    const other = backups.items.find((backup) => backup.id !== completed.id)!;
    await expect(
      adapter.startRestore({ backupId: other.id, idempotencyKey: key }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("mock adapter · devices, pairing and policy", () => {
  it("revokes a device", async () => {
    const { adapter } = setup();
    const devices = await adapter.listDevices();
    expect(devices).toHaveLength(3);
    const revoked = await adapter.revokeDevice(devices[0]!.id);
    expect(revoked.status).toBe("revoked");
    const after = await adapter.listDevices();
    expect(after.find((device) => device.id === revoked.id)?.status).toBe("revoked");
  });

  it("issues a one-time code and auto-claims it after the mock delay", async () => {
    const { adapter } = setup();
    vi.useFakeTimers();
    const base = Date.now();
    vi.setSystemTime(base);
    const pairing = await adapter.startPairing();
    expect(pairing.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(pairing.status).toBe("waiting");
    expect(new Date(pairing.expiresAt).getTime()).toBeGreaterThan(base);

    vi.setSystemTime(base + 8_000);
    const claimed = await adapter.getPairing(pairing.id);
    expect(claimed.status).toBe("claimed");
    expect(claimed.device?.name).toBeTruthy();

    const devices = await adapter.listDevices();
    expect(devices).toHaveLength(4);
  });

  it("rejects a stale policy version and accepts the current one", async () => {
    const { adapter } = setup();
    const policy = await adapter.getPolicy();
    expect(policy.version).toBe(3);

    const updated = await adapter.updatePolicy({ version: policy.version, retentionDays: 45 });
    expect(updated.version).toBe(4);
    expect(updated.retentionDays).toBe(45);

    await expect(
      adapter.updatePolicy({ version: policy.version, retentionDays: 60 }),
    ).rejects.toBeInstanceOf(AdapterError);
    await expect(
      adapter.updatePolicy({ version: policy.version, retentionDays: 60 }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
