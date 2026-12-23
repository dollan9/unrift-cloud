import { createHash } from "node:crypto";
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
import { HttpClient, type HttpClientOptions } from "./client";

interface HealthPayload {
  status?: "connected" | "degraded";
  protocolVersion?: string;
  capabilities?: AdapterHealth["capabilities"];
  components?: AdapterHealth["components"];
}

interface DownloadHead {
  size: number;
  checksum: string;
}

const DEFAULT_CAPABILITIES = {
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpAdapter implements UnriftAdapter {
  readonly id = "http";
  private readonly client: HttpClient;
  private readonly endpointLabel: string;

  constructor(options: HttpClientOptions) {
    this.client = new HttpClient(options);
    this.endpointLabel = new URL(options.baseUrl).host;
  }

  async health(): Promise<AdapterHealth> {
    const started = Date.now();
    try {
      const payload = await this.client.json<HealthPayload>("/health", { method: "GET" }, {
        retries: 0,
        timeoutMs: 4000,
      });
      const scanComponent = payload.components?.scan;
      const storageComponent = payload.components?.storage;
      const derivedStatus =
        payload.status === "degraded" ||
        storageComponent?.status === "unavailable" ||
        scanComponent?.status === "degraded"
          ? "degraded"
          : "connected";
      return {
        status: derivedStatus,
        mode: "live",
        protocolVersion: payload.protocolVersion || "1.0",
        endpointLabel: this.endpointLabel,
        latencyMs: Date.now() - started,
        lastHandshakeAt: new Date().toISOString(),
        sse: derivedStatus === "connected" ? "connected" : "idle",
        message:
          derivedStatus === "degraded"
            ? scanComponent?.message || storageComponent?.message || `Connected to ${this.endpointLabel} (degraded)`
            : `Connected to ${this.endpointLabel}`,
        capabilities: payload.capabilities ?? DEFAULT_CAPABILITIES,
        components: payload.components,
      };
    } catch (error) {
      return {
        status: "disconnected",
        mode: "live",
        protocolVersion: "1.0",
        endpointLabel: this.endpointLabel,
        latencyMs: Date.now() - started,
        lastHandshakeAt: null,
        sse: "disconnected",
        message:
          error instanceof AdapterError
            ? error.message
            : "Unrift backend is unreachable",
        capabilities: { ...DEFAULT_CAPABILITIES, events: false },
      };
    }
  }

  getOverview(date: string): Promise<DayOverview> {
    return this.client.json(`/overview?date=${encodeURIComponent(date)}`);
  }

  getStorageSummary(): Promise<StorageSummary> {
    return this.client.json("/storage/summary");
  }

  listDirectory(input: {
    path: string;
    cursor?: string | null;
    limit?: number;
    search?: string;
    sort?: "name" | "size" | "modified";
    direction?: "asc" | "desc";
  }): Promise<DirectoryListing> {
    const params = new URLSearchParams({ path: input.path });
    if (input.cursor) params.set("cursor", input.cursor);
    if (input.limit) params.set("limit", String(input.limit));
    if (input.search) params.set("search", input.search);
    if (input.sort) params.set("sort", input.sort);
    if (input.direction) params.set("direction", input.direction);
    return this.client.json(`/storage/list?${params.toString()}`);
  }

  async download(input: { path: string }): Promise<DownloadHandle> {
    const params = new URLSearchParams({ path: input.path });
    const head = await this.client.raw(
      `/storage/download?${params.toString()}`,
      { method: "HEAD" },
      { retries: 2 },
    );
    const sizeHeader = head.headers.get("x-unrift-object-size");
    const size = sizeHeader === null ? Number.NaN : Number(sizeHeader);
    const checksum = head.headers.get("x-checksum-sha256") || "";
    if (!Number.isInteger(size) || size < 0 || !checksum) {
      throw new AdapterError(
        "PROTOCOL",
        "Download metadata is incomplete (size / checksum headers missing)",
        { status: 502 },
      );
    }

    const name = input.path.split("/").pop() || "download";
    const hash = createHash("sha256");
    const client = this.client;
    let offset = 0;
    let failedAttempts = 0;
    let cancelled = false;
    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const maxRetries = 3;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          while (offset < size) {
            if (cancelled) {
              controller.close();
              return;
            }
            let response: Response;
            try {
              response = await client.raw(
                `/storage/download?${params.toString()}`,
                { headers: { Range: `bytes=${offset}-` } },
                { retries: 0, timeoutMs: 30_000 },
              );
            } catch (error) {
              failedAttempts += 1;
              if (failedAttempts > maxRetries) throw error;
              await sleep(300 * failedAttempts);
              continue;
            }
            if (offset > 0 && response.status === 200) {
              throw new AdapterError(
                "PROTOCOL",
                "Backend ignored the Range header; cannot resume transfer",
                { status: 502 },
              );
            }
            if (!response.body) {
              throw new AdapterError("PROTOCOL", "Empty download body", { status: 502 });
            }
            const reader = response.body.getReader();
            activeReader = reader;
            try {
              while (offset < size) {
                if (cancelled) break;
                const { done, value } = await reader.read();
                if (done) break;
                if (!value || value.byteLength === 0) continue;
                if (cancelled) break;
                const remaining = size - offset;
                const chunk = value.byteLength > remaining ? value.slice(0, remaining) : value;
                offset += chunk.byteLength;
                hash.update(chunk);
                controller.enqueue(chunk);
              }
            } catch (error) {
              failedAttempts += 1;
              if (failedAttempts > maxRetries) throw error;
              await sleep(300 * failedAttempts);
            } finally {
              activeReader = null;
              try {
                await reader.cancel();
              } catch {
                // ignore
              }
            }
            if (cancelled) return;
            if (offset < size) {
              failedAttempts += 1;
              if (failedAttempts > maxRetries) {
                throw new AdapterError("UNAVAILABLE", "Transfer stalled", { status: 503 });
              }
            }
          }

          const digest = hash.digest("hex");
          if (digest !== checksum) {
            controller.error(
              new AdapterError(
                "PROTOCOL",
                "Downloaded object failed checksum verification",
                { status: 502, details: { expected: checksum, actual: digest } },
              ),
            );
            return;
          }
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
      cancel() {
        cancelled = true;
        void activeReader?.cancel().catch(() => {
          // reader already released
        });
      },
    });

    return { name, bytes: size, checksum, stream };
  }

  listBackups(input?: {
    cursor?: string | null;
    limit?: number;
    sort?: "created" | "size" | "files" | "status" | "integrity";
    direction?: "asc" | "desc";
  }): Promise<BackupPage> {
    const params = new URLSearchParams();
    if (input?.cursor) params.set("cursor", input.cursor);
    if (input?.limit) params.set("limit", String(input.limit));
    if (input?.sort) params.set("sort", input.sort);
    if (input?.direction) params.set("direction", input.direction);
    const suffix = params.toString();
    return this.client.json(`/backups${suffix ? `?${suffix}` : ""}`);
  }

  startIntegrityCheck(): Promise<Job<IntegrityReport>> {
    return this.client.json(
      "/integrity-checks",
      { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } },
      { idempotencyKey: crypto.randomUUID() },
    );
  }

  getJob<T = unknown>(id: string): Promise<Job<T>> {
    return this.client.json(`/jobs/${encodeURIComponent(id)}`);
  }

  previewRestore(backupId: string): Promise<RestorePreview> {
    return this.client.json(
      "/restores/preview",
      {
        method: "POST",
        body: JSON.stringify({ backupId }),
        headers: { "Content-Type": "application/json" },
      },
      { idempotencyKey: crypto.randomUUID() },
    );
  }

  startRestore(input: {
    backupId: string;
    idempotencyKey: string;
  }): Promise<Job<RestoreResult>> {
    return this.client.json(
      "/restores",
      {
        method: "POST",
        body: JSON.stringify({ backupId: input.backupId }),
        headers: { "Content-Type": "application/json" },
      },
      { idempotencyKey: input.idempotencyKey },
    );
  }

  getPolicy(): Promise<BackupPolicy> {
    return this.client.json("/backup-policy");
  }

  async updatePolicy(
    input: Partial<BackupPolicy> & { version: number },
  ): Promise<BackupPolicy> {
    const { version, ...changes } = input;
    return this.client.json(
      "/backup-policy",
      {
        method: "PATCH",
        body: JSON.stringify(changes),
        headers: { "Content-Type": "application/json" },
      },
      { ifMatch: `"${version}"`, idempotencyKey: crypto.randomUUID() },
    );
  }

  listDevices(): Promise<Device[]> {
    return this.client.json("/devices");
  }

  revokeDevice(id: string): Promise<Device> {
    return this.client.json(
      `/devices/${encodeURIComponent(id)}/revoke`,
      { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } },
      { idempotencyKey: crypto.randomUUID() },
    );
  }

  startPairing(): Promise<PairingSession> {
    return this.client.json(
      "/pairing",
      { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } },
      { idempotencyKey: crypto.randomUUID() },
    );
  }

  getPairing(id: string): Promise<PairingSession> {
    return this.client.json(`/pairing/${encodeURIComponent(id)}`);
  }

  cancelPairing(id: string): Promise<PairingSession> {
    return this.client.json(
      `/pairing/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      { idempotencyKey: crypto.randomUUID() },
    );
  }

  async *subscribe(
    lastEventId?: string | null,
    signal?: AbortSignal,
  ): AsyncIterable<UnriftEvent> {
    let attempt = 0;
    let cursor = lastEventId || null;
    while (!signal?.aborted && attempt <= 4) {
      try {
        const headers: Record<string, string> = { Accept: "text/event-stream" };
        if (cursor) headers["Last-Event-ID"] = cursor;
        const response = await this.client.raw(
          "/events",
          { headers },
          { retries: 0, timeoutMs: 0, signal },
        );
        if (!response.body) {
          throw new AdapterError("PROTOCOL", "Event stream has no body", { status: 502 });
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!signal?.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            let id: string | null = null;
            const dataLines: string[] = [];
            for (const line of block.split("\n")) {
              if (line.startsWith("id:")) id = line.slice(3).trim();
              else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
            }
            if (!dataLines.length) continue;
            try {
              const event = JSON.parse(dataLines.join("\n")) as UnriftEvent;
              if (id) cursor = id;
              yield event;
            } catch {
              // Ignore malformed frames and keep the stream alive.
            }
          }
        }
        attempt = 0;
        if (signal?.aborted) return;
        await sleep(1000);
      } catch (error) {
        if (signal?.aborted) return;
        attempt += 1;
        await sleep(500 * 2 ** attempt);
      }
    }
  }
}
