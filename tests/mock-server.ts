import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { MockStore } from "@/lib/adapter/mock/store";
import { AdapterError } from "@/lib/adapter/types";

export interface MockServerOptions {
  token?: string;
  now?: Date;
  abortDownloadOnce?: boolean;
  sseTicks?: number;
}

export interface MockServer {
  url: string;
  token: string;
  store: MockStore;
  requests: { method: string; path: string; headers: IncomingMessage["headers"] }[];
  close: () => Promise<void>;
}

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

function sendJson(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export async function createMockServer(options: MockServerOptions = {}): Promise<MockServer> {
  const token = options.token ?? "test-token";
  const store = new MockStore({ now: options.now });
  const requests: MockServer["requests"] = [];
  let abortDownload = Boolean(options.abortDownloadOnce);
  const idempotency = new Map<string, string>();

  const server: Server = createServer(async (req, res) => {
    try {
      requests.push({ method: req.method || "GET", path: req.url || "/", headers: req.headers });
      if (req.headers.authorization !== `Bearer ${token}`) {
        return sendJson(res, 401, { error: "Invalid API token", code: "UNAUTHORIZED" });
      }
      if (req.headers["x-unrift-protocol"] && req.headers["x-unrift-protocol"] !== "1.0") {
        return sendJson(res, 400, { error: "Unsupported protocol version", code: "PROTOCOL" });
      }

      const url = new URL(req.url || "/", "http://localhost");
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const method = req.method || "GET";

      if (method === "GET" && path === "/health") {
        return sendJson(res, 200, {
          status: "connected",
          protocolVersion: "1.0",
          serverTime: new Date().toISOString(),
          capabilities: CAPABILITIES,
        });
      }

      if (method === "GET" && path === "/overview") {
        const date = url.searchParams.get("date");
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return sendJson(res, 400, { error: "date must be YYYY-MM-DD", code: "VALIDATION" });
        }
        return sendJson(res, 200, store.getOverview(date));
      }

      if (method === "GET" && path === "/storage/summary") {
        return sendJson(res, 200, store.getStorageSummary());
      }

      if (method === "GET" && path === "/storage/list") {
        const listing = store.listDirectory({
          path: url.searchParams.get("path") || "/",
          cursor: url.searchParams.get("cursor"),
          limit: Number(url.searchParams.get("limit") || 25),
          search: url.searchParams.get("search") || undefined,
          sort: (url.searchParams.get("sort") as "name" | "size" | "modified" | null) || undefined,
          direction: (url.searchParams.get("direction") as "asc" | "desc" | null) || undefined,
        });
        return sendJson(res, 200, listing);
      }

      if ((method === "GET" || method === "HEAD") && path === "/storage/download") {
        const file = store.download(url.searchParams.get("path") || "");
        const content = Buffer.from(file.content);
        const headers = {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${file.name.replace(/"/g, "")}"`,
          "X-Checksum-Sha256": file.checksum,
          "X-Unrift-Object-Size": String(content.length),
          "Accept-Ranges": "bytes",
        };
        if (method === "HEAD") {
          res.writeHead(200, { ...headers, "Content-Length": content.length });
          return res.end();
        }
        const range = /^bytes=(\d+)-$/.exec(req.headers.range || "");
        const start = range ? Number(range[1]) : 0;
        if (start >= content.length) {
          res.writeHead(416, { "Content-Range": `bytes */${content.length}` });
          return res.end();
        }
        const slice = content.subarray(start);
        res.writeHead(range ? 206 : 200, {
          ...headers,
          "Content-Length": slice.length,
          ...(range ? { "Content-Range": `bytes ${start}-${content.length - 1}/${content.length}` } : {}),
        });
        if (abortDownload && slice.length > 20) {
          abortDownload = false;
          res.write(slice.subarray(0, Math.floor(slice.length / 2)));
          setTimeout(() => res.destroy(), 15);
          return;
        }
        return res.end(slice);
      }

      if (method === "GET" && path === "/backups") {
        return sendJson(
          res,
          200,
          store.getBackups({
            cursor: url.searchParams.get("cursor"),
            limit: Number(url.searchParams.get("limit") || 10),
            sort: (url.searchParams.get("sort") as "created" | "size" | "files" | "status" | "integrity" | null) || undefined,
            direction: (url.searchParams.get("direction") as "asc" | "desc" | null) || undefined,
          }),
        );
      }

      if (method === "POST" && path === "/integrity-checks") {
        await readBody(req);
        const key = req.headers["idempotency-key"] as string | undefined;
        if (key && idempotency.has(key)) {
          return sendJson(res, 200, store.getJob(idempotency.get(key)!));
        }
        const job = store.startIntegrityCheck();
        if (key) idempotency.set(key, job.id);
        return sendJson(res, 202, job);
      }

      if (method === "GET" && path.startsWith("/jobs/")) {
        const id = decodeURIComponent(path.slice("/jobs/".length));
        return sendJson(res, 200, store.getJob(id));
      }

      if (method === "POST" && path === "/restores/preview") {
        const body = JSON.parse((await readBody(req)) || "{}") as { backupId?: string };
        if (!body.backupId) return sendJson(res, 400, { error: "backupId is required", code: "VALIDATION" });
        return sendJson(res, 200, store.previewRestore(body.backupId));
      }

      if (method === "POST" && path === "/restores") {
        const body = JSON.parse((await readBody(req)) || "{}") as { backupId?: string };
        const key = req.headers["idempotency-key"] as string | undefined;
        if (!key) return sendJson(res, 400, { error: "Idempotency-Key header is required", code: "VALIDATION" });
        if (!body.backupId) return sendJson(res, 400, { error: "backupId is required", code: "VALIDATION" });
        const job = store.startRestore({ backupId: body.backupId, idempotencyKey: key });
        return sendJson(res, 202, job);
      }

      if (path === "/backup-policy" && method === "GET") {
        const policy = store.getPolicy();
        return sendJson(res, 200, policy, { ETag: `"${policy.version}"` });
      }

      if (path === "/backup-policy" && method === "PATCH") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const ifMatch = req.headers["if-match"] as string | undefined;
        const version = Number(String(ifMatch || "").replace(/"/g, ""));
        if (!Number.isFinite(version)) {
          return sendJson(res, 428, { error: "If-Match header is required", code: "VALIDATION" });
        }
        const policy = store.updatePolicy({ ...body, version } as never);
        return sendJson(res, 200, policy, { ETag: `"${policy.version}"` });
      }

      if (method === "GET" && path === "/devices") {
        return sendJson(res, 200, store.listDevices());
      }

      if (method === "POST" && path.startsWith("/devices/") && path.endsWith("/revoke")) {
        const id = decodeURIComponent(path.slice("/devices/".length, -"/revoke".length));
        return sendJson(res, 200, store.revokeDevice(id));
      }

      if (method === "POST" && path === "/pairing") {
        await readBody(req);
        return sendJson(res, 201, store.startPairing());
      }

      if (path.startsWith("/pairing/")) {
        const id = decodeURIComponent(path.slice("/pairing/".length));
        if (method === "GET") return sendJson(res, 200, store.getPairing(id));
        if (method === "DELETE") return sendJson(res, 200, store.cancelPairing(id));
      }

      if (method === "GET" && path === "/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        let tick = 0;
        const writeEvent = (event: unknown, id: string = randomUUID()) => {
          res.write(`id: ${id}\ndata: ${JSON.stringify(event)}\n\n`);
        };
        writeEvent({
          id: "sse-open",
          type: "connection",
          at: new Date().toISOString(),
          payload: { status: "connected" },
        }, "sse-open");
        const interval = setInterval(() => {
          tick += 1;
          writeEvent({
            id: `hb-${tick}`,
            type: "heartbeat",
            at: new Date().toISOString(),
            payload: { tick },
          }, `hb-${tick}`);
          if (tick >= (options.sseTicks ?? 20)) {
            clearInterval(interval);
            res.end();
          }
        }, 500);
        req.on("close", () => clearInterval(interval));
        return;
      }

      return sendJson(res, 404, { error: `No route for ${method} ${path}`, code: "NOT_FOUND" });
    } catch (error) {
      if (error instanceof AdapterError) {
        return sendJson(res, error.status, { error: error.message, code: error.code, details: error.details });
      }
      return sendJson(res, 500, { error: "Mock server error", code: "INTERNAL" });
    }
  });

  const sockets = new Set<import("node:net").Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind mock server");
  const url = `http://127.0.0.1:${address.port}`;

  return {
    url,
    token,
    store,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const socket of sockets) socket.destroy();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
