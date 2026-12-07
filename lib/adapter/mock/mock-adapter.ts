import {
  AdapterError,
  type AdapterHealth,
  type BackupPage,
  type BackupPolicy,
  type DayOverview,
  type Device,
  type DirectoryListing,
  type DownloadHandle,
  type IntegrityReport,
  type Job,
  type PairingSession,
  type RestorePreview,
  type RestoreResult,
  type StorageSummary,
  type UnriftAdapter,
  type UnriftEvent,
} from "../types";
import { MockStore } from "./store";

const CAPABILITIES = {
  overview: true,
  storage: true,
  explorer: true,
  downloads: true,
  backups: true,
  restore: true,
  integrity: true,
  pairing: true,
  devices: true,
  policy: true,
  events: true,
};

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

export class MockAdapter implements UnriftAdapter {
  readonly id = "mock";
  private readonly store: MockStore;
  private readonly latencyMs: number;

  constructor(options: { store?: MockStore; latencyMs?: number } = {}) {
    this.store = options.store ?? new MockStore();
    this.latencyMs = options.latencyMs ?? 0;
  }

  private async tick(): Promise<void> {
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }
  }

  async health(): Promise<AdapterHealth> {
    await this.tick();
    return {
      status: "connected",
      mode: "mock",
      protocolVersion: "1.0",
      endpointLabel: "mock://unrift-isolated",
      latencyMs: 12,
      lastHandshakeAt: new Date().toISOString(),
      sse: "connected",
      message: "Isolated mock adapter. Synthetic data only.",
      capabilities: CAPABILITIES,
    };
  }

  async getOverview(date: string): Promise<DayOverview> {
    await this.tick();
    return this.store.getOverview(date);
  }

  async getStorageSummary(): Promise<StorageSummary> {
    await this.tick();
    return this.store.getStorageSummary();
  }

  async listDirectory(input: {
    path: string;
    cursor?: string | null;
    limit?: number;
    search?: string;
    sort?: "name" | "size" | "modified";
    direction?: "asc" | "desc";
  }): Promise<DirectoryListing> {
    await this.tick();
    return this.store.listDirectory(input);
  }

  async download(input: { path: string }): Promise<DownloadHandle> {
    await this.tick();
    const file = this.store.download(input.path);
    const bytes = new TextEncoder().encode(file.content);
    return {
      name: file.name,
      bytes: bytes.byteLength,
      checksum: file.checksum,
      stream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    };
  }

  async listBackups(input?: {
    cursor?: string | null;
    limit?: number;
    sort?: "created" | "size" | "files" | "status" | "integrity";
    direction?: "asc" | "desc";
  }): Promise<BackupPage> {
    await this.tick();
    return this.store.getBackups(input);
  }

  async startIntegrityCheck(): Promise<Job<IntegrityReport>> {
    await this.tick();
    return this.store.startIntegrityCheck();
  }

  async getJob<T = unknown>(id: string): Promise<Job<T>> {
    await this.tick();
    return this.store.getJob<T>(id);
  }

  async previewRestore(backupId: string): Promise<RestorePreview> {
    await this.tick();
    return this.store.previewRestore(backupId);
  }

  async startRestore(input: {
    backupId: string;
    idempotencyKey: string;
  }): Promise<Job<RestoreResult>> {
    await this.tick();
    return this.store.startRestore(input);
  }

  async getPolicy(): Promise<BackupPolicy> {
    await this.tick();
    return this.store.getPolicy();
  }

  async updatePolicy(
    input: Partial<BackupPolicy> & { version: number },
  ): Promise<BackupPolicy> {
    await this.tick();
    return this.store.updatePolicy(input);
  }

  async listDevices(): Promise<Device[]> {
    await this.tick();
    return this.store.listDevices();
  }

  async revokeDevice(id: string): Promise<Device> {
    await this.tick();
    return this.store.revokeDevice(id);
  }

  async startPairing(): Promise<PairingSession> {
    await this.tick();
    return this.store.startPairing();
  }

  async getPairing(id: string): Promise<PairingSession> {
    await this.tick();
    return this.store.getPairing(id);
  }

  async cancelPairing(id: string): Promise<PairingSession> {
    await this.tick();
    return this.store.cancelPairing(id);
  }

  async *subscribe(
    lastEventId?: string | null,
    signal?: AbortSignal,
  ): AsyncIterable<UnriftEvent> {
    yield {
      id: lastEventId || "mock-connection",
      type: "connection",
      at: new Date().toISOString(),
      payload: { status: "connected", mode: "mock" },
    };
    const seen = new Set<string>();
    if (lastEventId) seen.add(lastEventId);
    for (let i = 0; !signal?.aborted && i < 120; i += 1) {
      await abortableSleep(4000, signal);
      if (signal?.aborted) return;
      let emitted = false;
      for (const event of this.store.getEventLog()) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        emitted = true;
        yield event;
      }
      if (!emitted) {
        yield {
          id: `hb-${Date.now()}`,
          type: "heartbeat",
          at: new Date().toISOString(),
          payload: {},
        };
      }
    }
  }

  /** Exposed for tests and the local mock server. */
  getStore(): MockStore {
    return this.store;
  }
}

const DISCONNECTED_CAPABILITIES = {
  overview: false,
  storage: false,
  explorer: false,
  downloads: false,
  backups: false,
  restore: false,
  integrity: false,
  pairing: false,
  devices: false,
  policy: false,
  events: false,
};

function unavailable(): never {
  throw new AdapterError(
    "UNAVAILABLE",
    "Unrift is not connected. Add the backend credentials in Settings → Connect Unrift.",
    { status: 503 },
  );
}

export class DisconnectedAdapter implements UnriftAdapter {
  readonly id = "disconnected";
  private readonly reason: string | null;

  constructor(reason: string | null = null) {
    this.reason = reason;
  }

  async health(): Promise<AdapterHealth> {
    return {
      status: "disconnected",
      mode: "unconfigured",
      protocolVersion: "1.0",
      endpointLabel: null,
      latencyMs: null,
      lastHandshakeAt: null,
      sse: "idle",
      message:
        this.reason ??
        "No Unrift backend is configured. Set the adapter environment variables to connect.",
      capabilities: DISCONNECTED_CAPABILITIES,
    };
  }

  async getOverview(): Promise<DayOverview> {
    return unavailable();
  }
  async getStorageSummary(): Promise<StorageSummary> {
    return unavailable();
  }
  async listDirectory(): Promise<DirectoryListing> {
    return unavailable();
  }
  async download(): Promise<DownloadHandle> {
    return unavailable();
  }
  async listBackups(): Promise<BackupPage> {
    return unavailable();
  }
  async startIntegrityCheck(): Promise<Job<IntegrityReport>> {
    return unavailable();
  }
  async getJob<T>(): Promise<Job<T>> {
    return unavailable();
  }
  async previewRestore(): Promise<RestorePreview> {
    return unavailable();
  }
  async startRestore(): Promise<Job<RestoreResult>> {
    return unavailable();
  }
  async getPolicy(): Promise<BackupPolicy> {
    return unavailable();
  }
  async updatePolicy(): Promise<BackupPolicy> {
    return unavailable();
  }
  async listDevices(): Promise<Device[]> {
    return unavailable();
  }
  async revokeDevice(): Promise<Device> {
    return unavailable();
  }
  async startPairing(): Promise<PairingSession> {
    return unavailable();
  }
  async getPairing(): Promise<PairingSession> {
    return unavailable();
  }
  async cancelPairing(): Promise<PairingSession> {
    return unavailable();
  }
  async *subscribe(
    _lastEventId?: string | null,
    signal?: AbortSignal,
  ): AsyncIterable<UnriftEvent> {
    yield {
      id: "disconnected",
      type: "connection",
      at: new Date().toISOString(),
      payload: { status: "disconnected" },
    };
    while (!signal?.aborted) {
      await abortableSleep(15_000, signal);
      if (signal?.aborted) return;
      yield {
        id: `hb-${Date.now()}`,
        type: "heartbeat",
        at: new Date().toISOString(),
        payload: {},
      };
    }
  }
}
