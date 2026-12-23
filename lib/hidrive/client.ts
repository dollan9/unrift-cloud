import {parseRootQuota} from "./quota";
import { getHiDriveAccessToken, clearCachedHiDriveToken } from "./auth";
import { HIDRIVE_API_BASE_URL } from "./config";
import {
  HiDriveApiError,
  HiDriveConfirmationError,
  apiErrorForStatus,
} from "./errors";

export type HiDriveSort = "name" | "size" | "mtime" | "type" | "category";

export interface HiDriveEntry {
  id: string | null;
  name: string;
  path: string;
  type: "dir" | "file" | "symlink";
  directory: boolean;
  size: number | null;
  modifiedAt: string | null;
  mimeType: string | null;
  memberCount: number | null;
  readable: boolean | null;
  writable: boolean | null;
}

export interface HiDriveListing {
  path: string;
  name: string;
  id: string | null;
  totalMembers: number;
  offset: number;
  limit: number;
  entries: HiDriveEntry[];
  nextOffset: number | null;
}

export interface HiDriveRange {
  start: number;
  end?: number;
}

export interface HiDriveClientOptions {
  accessToken?: string;
  tokenProvider?: () => Promise<string>;
  refreshToken?: () => Promise<string>;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface RawEntry {
  id?: unknown;
  name?: unknown;
  path?: unknown;
  type?: unknown;
  size?: unknown;
  mtime?: unknown;
  mime_type?: unknown;
  nmembers?: unknown;
  readable?: unknown;
  writable?: unknown;
}

interface RawListing extends RawEntry {
  members?: unknown;
}

interface RawError {
  msg?: unknown;
  code?: unknown;
}

const LIST_FIELDS = [
  "id",
  "name",
  "path",
  "type",
  "size",
  "mtime",
  "mime_type",
  "nmembers",
  "readable",
  "writable",
  "members.id",
  "members.name",
  "members.path",
  "members.type",
  "members.size",
  "members.mtime",
  "members.mime_type",
  "members.nmembers",
  "members.readable",
  "members.writable",
].join(",");

const META_FIELDS = [
  "id",
  "name",
  "path",
  "type",
  "size",
  "mtime",
  "mime_type",
  "nmembers",
  "readable",
  "writable",
].join(",");

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? decode(value) : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function asIso(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value > 1_000_000_000_000 ? value : value * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    if (/^\d+$/.test(value)) return asIso(Number(value));
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function normalizeEntry(raw: RawEntry, parentPath: string): HiDriveEntry {
  const name = asString(raw.name) ?? "";
  const type =
    raw.type === "dir" || raw.type === "file" || raw.type === "symlink" ? raw.type : "file";
  const path =
    asString(raw.path) ||
    `${parentPath === "/" ? "" : parentPath.replace(/\/+$/, "")}/${name}`;
  return {
    id: asString(raw.id),
    name,
    path,
    type,
    directory: type === "dir",
    size: asNumber(raw.size),
    modifiedAt: asIso(raw.mtime),
    mimeType: asString(raw.mime_type),
    memberCount: asNumber(raw.nmembers),
    readable: asBoolean(raw.readable),
    writable: asBoolean(raw.writable),
  };
}

function normalizePath(path: string): string {
  if (typeof path !== "string" || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new HiDriveApiError("The HiDrive path contains invalid characters.", "INVALID_PATH", 400);
  }
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (normalized.split("/").some((segment) => segment === "..")) {
    throw new HiDriveApiError("The HiDrive path may not contain '..'.", "INVALID_PATH", 400);
  }
  return normalized;
}

function splitPath(path: string): { dir: string; name: string } {
  const normalized = normalizePath(path).replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  const dir = index <= 0 ? "/" : normalized.slice(0, index);
  const name = normalized.slice(index + 1);
  if (!name) throw new HiDriveApiError("A file name is required.", "INVALID_PATH", 400);
  return { dir, name };
}

export class HiDriveClient {
  private readonly accessToken: string | null;
  private readonly tokenProvider: (() => Promise<string>) | null;
  private readonly refreshToken: (() => Promise<string>) | null;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: HiDriveClientOptions = {}) {
    if (!options.accessToken && !options.tokenProvider) {
      throw new Error("A HiDrive access token or token provider is required.");
    }
    this.accessToken = options.accessToken ?? null;
    this.tokenProvider = options.tokenProvider ?? null;
    this.refreshToken = options.refreshToken ?? null;
    this.baseUrl = (options.baseUrl ?? HIDRIVE_API_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  private async token(forceRefresh = false): Promise<string> {
    if (this.accessToken && !forceRefresh) return this.accessToken;
    if (!this.tokenProvider) return this.accessToken ?? "";
    return this.tokenProvider();
  }

  private async send(
    method: string,
    pathname: string,
    query: Record<string, string | undefined>,
    init: RequestInit = {},
    attempt = 0,
  ): Promise<Response> {
    const url = new URL(`${this.baseUrl}/${pathname.replace(/^\/+/, "")}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }

    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${await this.token(attempt > 0)}`);
    headers.set("Accept", "application/json");

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        method,
        redirect:"error",
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new HiDriveApiError("The HiDrive API could not be reached.", "NETWORK", 502);
    }

    if (response.status === 401 && attempt === 0 && this.refreshToken) {
      clearCachedHiDriveToken();
      await this.refreshToken();
      return this.send(method, pathname, query, init, 1);
    }

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as RawError | null;
      const remoteCode =
        typeof payload?.code === "string" || typeof payload?.code === "number"
          ? String(payload.code)
          : null;
      throw apiErrorForStatus(response.status, remoteCode);
    }
    return response;
  }

  private async json<T>(response: Response): Promise<T> {
    try {
      return (await response.json()) as T;
    } catch {
      throw new HiDriveApiError(
        "HiDrive returned an unreadable response.",
        "INVALID_RESPONSE",
        502,
      );
    }
  }

  async list(
    path = "/",
    options: {
      offset?: number;
      limit?: number;
      sort?: HiDriveSort;
      direction?: "asc" | "desc";
    } = {},
  ): Promise<HiDriveListing> {
    const normalized = normalizePath(path);
    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.max(1, options.limit ?? 100);
    const sort = options.sort
      ? `${options.direction === "desc" ? "-" : ""}${options.sort}`
      : undefined;
    const response = await this.send("GET", "dir", {
      path: normalized,
      members: "all",
      fields: LIST_FIELDS,
      limit: `${offset},${limit}`,
      sort,
    });
    const data = await this.json<RawListing>(response);
    const members = Array.isArray(data.members) ? (data.members as RawEntry[]) : [];
    const entries = members.map((member) => normalizeEntry(member, normalized));
    const totalMembers = asNumber(data.nmembers) ?? entries.length;
    const nextOffset = offset + entries.length < totalMembers ? offset + entries.length : null;
    return {
      path: asString(data.path) ?? normalized,
      name: asString(data.name) ?? "",
      id: asString(data.id),
      totalMembers,
      offset,
      limit,
      entries,
      nextOffset,
    };
  }

  /** Read-only quota lookup using this client's existing scoped grant and refresh strategy. */
  async rootPackageQuota(){
    const data=await this.json<unknown>(await this.send("GET","zone",{}));
    const q=parseRootQuota(data);if(q||!Array.isArray(data)||data.some(r=>r?.name==="root"))return q;
    const fallback=await this.json<{quota?:number}>(await this.send("GET","features",{fields:"quota"}));
    if(typeof fallback.quota!=="number"||!Number.isSafeInteger(fallback.quota)||fallback.quota<=0)return null;
    return {totalBytes:fallback.quota,usedBytes:null,availableBytes:null,scope:"package" as const,source:"tariff_features" as const,checkedAt:new Date().toISOString()};
  }

  async archiveHome():Promise<{account:string;home:string;alias:string}>{
    const r=await this.json<Record<string,unknown>>(await this.send("GET","user/me",{fields:"alias,home,home_id"}));
    const alias=asString(r.alias), raw=asString(r.home), account=asString(r.home_id);
    if(!alias || !raw || !account)throw new HiDriveApiError("HiDrive did not identify a private home folder.","ARCHIVE_HOME",409);
    const home=normalizePath(raw.replace(/^\/?root(?=\/users\/)/,"")).replace(/\/$/,"");
    if(!/^\/users\/[^/]+$/.test(home))throw new HiDriveApiError("Archive requires a verified private home directory.","ARCHIVE_HOME",409);
    return {account,home,alias};
  }
  async archiveDirectory(path:string):Promise<void>{
    try{if((await this.stat(path)).type!=="dir")throw new HiDriveApiError("Archive destination is not a directory.","ARCHIVE_DESTINATION",409);return;}
    catch(e){if(!(e instanceof HiDriveApiError) || e.status!==404)throw e;}
    try {const r=await this.send("POST","dir",{path:normalizePath(path)});await r.body?.cancel();}
    catch(e){if(!(e instanceof HiDriveApiError) || e.status!==409)throw e;}
    if((await this.stat(path)).type!=="dir")throw new HiDriveApiError("Archive destination is not a directory.","ARCHIVE_DESTINATION",409);
  }

  async stat(path: string): Promise<HiDriveEntry> {
    const normalized = normalizePath(path);
    const response = await this.send("GET", "meta", {
      path: normalized,
      fields: META_FIELDS,
    });
    return normalizeEntry(await this.json<RawEntry>(response), "/");
  }

  async download(path: string, range?: HiDriveRange): Promise<Response> {
    const headers: Record<string, string> = {};
    if (range) {
      if (!Number.isInteger(range.start) || range.start < 0) {
        throw new HiDriveApiError("The Range start must be a non-negative integer.", "INVALID_RANGE", 400);
      }
      if (range.end !== undefined && (!Number.isInteger(range.end) || range.end < range.start)) {
        throw new HiDriveApiError("The Range end must not precede the start.", "INVALID_RANGE", 400);
      }
      headers.Range = `bytes=${range.start}-${range.end ?? ""}`;
    }
    return this.send("GET", "file", { path: normalizePath(path) }, { headers });
  }

  async upload(
    path: string,
    body: BodyInit,
    options: { contentType?: string; overwrite?: boolean } = {},
  ): Promise<HiDriveEntry> {
    const { dir, name } = splitPath(path);
    const method = options.overwrite ? "PUT" : "POST";
    const init: RequestInit & { duplex?: "half" } = {
      method,
      body,
      headers: { "Content-Type": options.contentType ?? "application/octet-stream" },
    };
    if (body instanceof ReadableStream) init.duplex = "half";
    const response = await this.send(method, "file", { dir, name }, init);
    return normalizeEntry(await this.json<RawEntry>(response), dir);
  }

  async remove(
    path: string,
    options: { confirm: true; kind: "file" | "dir"; recursive?: boolean },
  ): Promise<void> {
    if (options?.confirm !== true) {
      throw new HiDriveConfirmationError(
        "Deleting a HiDrive object requires explicit confirmation.",
      );
    }
    if (options.kind === "dir") {
      await this.send("DELETE", "dir", {
        path: normalizePath(path),
        recursive: options.recursive ? "true" : undefined,
      });
      return;
    }
    await this.send("DELETE", "file", { path: normalizePath(path) });
  }
}

export function createHiDriveClient(): HiDriveClient {
  return new HiDriveClient({
    tokenProvider: () => getHiDriveAccessToken(),
    refreshToken: () => getHiDriveAccessToken({ forceRefresh: true }),
  });
}
