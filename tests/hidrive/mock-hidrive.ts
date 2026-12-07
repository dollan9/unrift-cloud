import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

interface MockNode {
  type: "dir" | "file";
  content?: Buffer;
  mimeType?: string;
  mtime: number;
}

interface RecordedRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  body: string;
}

export interface MockHiDrive {
  apiUrl: string;
  tokenUrl: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

const ACCESS_TOKEN = "test-access";
const CLIENT_ID = "client-123";
const CLIENT_SECRET = "secret-456";

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function pathOf(url: URL): string {
  return url.pathname.replace(/^\/2\.1/, "") || "/";
}

function encodeValue(value: string): string {
  return encodeURIComponent(value);
}

function childNames(nodes: Map<string, MockNode>, dir: string): string[] {
  const prefix = dir === "/" ? "/" : `${dir}/`;
  const names: string[] = [];
  for (const key of nodes.keys()) {
    if (key === dir || !key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    if (rest && !rest.includes("/")) names.push(rest);
  }
  return names;
}

function directorySize(nodes: Map<string, MockNode>, dir: string): number {
  const prefix = dir === "/" ? "/" : `${dir}/`;
  let total = 0;
  for (const [key, node] of nodes) {
    if (key.startsWith(prefix) && node.type === "file") total += node.content?.length ?? 0;
  }
  return total;
}

function describe(nodes: Map<string, MockNode>, parent: string, name: string) {
  const path = parent === "/" ? `/${name}` : `${parent}/${name}`;
  const node = nodes.get(path);
  if (!node) return null;
  const isDir = node.type === "dir";
  return {
    id: `id-${encodeValue(path).replace(/%/g, "").slice(0, 24)}`,
    name: encodeValue(name),
    path: encodeValue(path),
    type: node.type,
    size: isDir ? directorySize(nodes, path) : node.content?.length ?? 0,
    mtime: node.mtime,
    mime_type: isDir ? undefined : node.mimeType ?? "application/octet-stream",
    nmembers: isDir ? childNames(nodes, path).length : undefined,
    readable: true,
    writable: true,
  };
}

export async function createMockHiDrive(): Promise<MockHiDrive> {
  const nodes = new Map<string, MockNode>();
  const requests: RecordedRequest[] = [];
  const mtime = 1_700_000_000;
  nodes.set("/", { type: "dir", mtime });
  nodes.set("/Documents", { type: "dir", mtime });
  nodes.set("/Documents/notes.txt", {
    type: "file",
    content: Buffer.from("hello world"),
    mimeType: "text/plain",
    mtime,
  });
  nodes.set("/Documents/rapport 2026.txt", {
    type: "file",
    content: Buffer.from("range me"),
    mimeType: "text/plain",
    mtime,
  });
  nodes.set("/Photos", { type: "dir", mtime });
  nodes.set("/Photos/sommar.jpg", {
    type: "file",
    content: Buffer.from("jpeg-bytes"),
    mimeType: "image/jpeg",
    mtime,
  });
  nodes.set("/Empty", { type: "dir", mtime });

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const method = req.method || "GET";
    const body = await readBody(req);
    requests.push({
      method,
      path: req.url || "/",
      authorization: req.headers.authorization,
      body,
    });

    if (url.pathname === "/oauth2/token") {
      const form = new URLSearchParams(body);
      if (
        form.get("client_id") !== CLIENT_ID ||
        form.get("client_secret") !== CLIENT_SECRET
      ) {
        return sendJson(res, 400, {
          error: "invalid_client",
          error_description: "unknown client id or wrong client secret",
        });
      }
      if (form.get("grant_type") === "authorization_code") {
        if (form.get("code") !== "valid-code") {
          return sendJson(res, 400, {
            error: "invalid_grant",
            error_description: "unknown code",
          });
        }
        return sendJson(res, 200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          token_type: "Bearer",
          scope: "admin,rw",
          userid: "user-1",
          alias: "operator",
        });
      }
      if (form.get("grant_type") === "refresh_token") {
        if (form.get("refresh_token") === "expired") {
          return sendJson(res, 401, {
            error: "error",
            error_description: "refresh token is no longer valid",
          });
        }
        if (form.get("refresh_token") !== "refresh-1") {
          return sendJson(res, 400, {
            error: "invalid_grant",
            error_description: "unknown refresh token",
          });
        }
        return sendJson(res, 200, {
          access_token: "access-2",
          refresh_token: "refresh-1",
          expires_in: 3600,
          token_type: "Bearer",
          scope: "admin,rw",
          userid: "user-1",
          alias: "operator",
        });
      }
      return sendJson(res, 400, {
        error: "invalid_request",
        error_description: "missing grant_type",
      });
    }

    if (!url.pathname.startsWith("/2.1/")) {
      return sendJson(res, 404, { msg: "not found", code: "404" });
    }
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      return sendJson(res, 401, { msg: "unauthorized", code: "401" });
    }

    const path = decodeURIComponent(pathOf(url));
    const query = url.searchParams;

    if (method === "GET" && path === "/dir") {
      const target = decodeURIComponent(query.get("path") || "/");
      const node = nodes.get(target);
      if (!node || node.type !== "dir") {
        return sendJson(res, 404, { msg: "directory not found", code: "404" });
      }
      let names = childNames(nodes, target);
      const sort = query.get("sort") || "name";
      const descending = sort.startsWith("-");
      const field = descending ? sort.slice(1) : sort;
      if (field !== "none") {
        names.sort((a, b) => {
          const left = nodes.get(target === "/" ? `/${a}` : `${target}/${a}`)!;
          const right = nodes.get(target === "/" ? `/${b}` : `${target}/${b}`)!;
          let compare = 0;
          if (field === "type") compare = left.type.localeCompare(right.type);
          else if (field === "size") {
            compare = (left.content?.length ?? 0) - (right.content?.length ?? 0);
          } else if (field === "mtime") compare = left.mtime - right.mtime;
          else compare = a.localeCompare(b);
          if (compare === 0) compare = a.localeCompare(b);
          return descending ? -compare : compare;
        });
      }

      const limitRaw = query.get("limit") || "0,100";
      const [offsetRaw, limitRawValue] = limitRaw.includes(",")
        ? limitRaw.split(",")
        : ["0", limitRaw];
      const offset = Math.max(0, Number(offsetRaw) || 0);
      const limit = Math.max(1, Number(limitRawValue) || 100);
      const page = names.slice(offset, offset + limit);
      const info = describe(nodes, "/", target === "/" ? "" : target) ?? {
        id: null,
        name: "",
        path: encodeValue(target),
        type: "dir",
        size: directorySize(nodes, target),
        mtime,
      };
      return sendJson(res, 200, {
        ...info,
        nmembers: names.length,
        members: page.map((name) => describe(nodes, target, name)).filter(Boolean),
      });
    }

    if (method === "GET" && path === "/meta") {
      const target = decodeURIComponent(query.get("path") || "/");
      if (target === "/") {
        return sendJson(res, 200, {
          id: "root",
          name: "",
          path: encodeValue("/"),
          type: "dir",
          size: directorySize(nodes, "/"),
          mtime,
          nmembers: childNames(nodes, "/").length,
          readable: true,
          writable: true,
        });
      }
      const name = target.slice(target.lastIndexOf("/") + 1);
      const parent = target.slice(0, target.lastIndexOf("/")) || "/";
      const info = describe(nodes, parent, name);
      if (!info) return sendJson(res, 404, { msg: "object not found", code: "404" });
      return sendJson(res, 200, info);
    }

    if (method === "GET" && path === "/file") {
      const target = decodeURIComponent(query.get("path") || "");
      const node = nodes.get(target);
      if (!node || node.type !== "file") {
        return sendJson(res, 404, { msg: "file not found", code: "404" });
      }
      const content = node.content ?? Buffer.alloc(0);
      const headers: Record<string, string | number> = {
        "Content-Type": node.mimeType ?? "application/octet-stream",
        "Accept-Ranges": "bytes",
      };
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
      if (range) {
        const start = Number(range[1]);
        if (start >= content.length) {
          res.writeHead(416, { "Content-Range": `bytes */${content.length}` });
          return res.end();
        }
        const end = range[2] ? Math.min(Number(range[2]), content.length - 1) : content.length - 1;
        const slice = content.subarray(start, end + 1);
        res.writeHead(206, {
          ...headers,
          "Content-Range": `bytes ${start}-${end}/${content.length}`,
          "Content-Length": slice.length,
        });
        return res.end(slice);
      }
      res.writeHead(200, { ...headers, "Content-Length": content.length });
      return res.end(content);
    }

    if ((method === "POST" || method === "PUT") && path === "/file") {
      const dir = decodeURIComponent(query.get("dir") || "/");
      const name = query.get("name") || "";
      const parent = nodes.get(dir);
      if (!parent || parent.type !== "dir") {
        return sendJson(res, 404, { msg: "directory not found", code: "404" });
      }
      if (!name) return sendJson(res, 400, { msg: "name is missing", code: "400" });
      const target = dir === "/" ? `/${name}` : `${dir}/${name}`;
      if (method === "POST" && nodes.has(target)) {
        return sendJson(res, 409, { msg: "file exists", code: "409" });
      }
      nodes.set(target, {
        type: "file",
        content: Buffer.from(body),
        mimeType: req.headers["content-type"] || "application/octet-stream",
        mtime,
      });
      const info = describe(nodes, dir, name);
      return sendJson(res, method === "POST" ? 201 : 200, info);
    }

    if (method === "DELETE" && path === "/file") {
      const target = decodeURIComponent(query.get("path") || "");
      const node = nodes.get(target);
      if (!node || node.type !== "file") {
        return sendJson(res, 404, { msg: "file not found", code: "404" });
      }
      nodes.delete(target);
      res.writeHead(204);
      return res.end();
    }

    if (method === "DELETE" && path === "/dir") {
      const target = decodeURIComponent(query.get("path") || "/");
      const node = nodes.get(target);
      if (!node || node.type !== "dir" || target === "/") {
        return sendJson(res, 404, { msg: "directory not found", code: "404" });
      }
      const children = childNames(nodes, target);
      if (children.length > 0 && query.get("recursive") !== "true") {
        return sendJson(res, 409, { msg: "directory is not empty", code: "409" });
      }
      for (const key of [...nodes.keys()]) {
        if (key === target || key.startsWith(`${target}/`)) nodes.delete(key);
      }
      res.writeHead(204);
      return res.end();
    }

    return sendJson(res, 404, { msg: `unhandled ${method} ${path}`, code: "404" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server did not bind");
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    apiUrl: `${origin}/2.1`,
    tokenUrl: `${origin}/oauth2/token`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export const mockCredentials = {
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  accessToken: ACCESS_TOKEN,
  refreshToken: "refresh-1",
};
