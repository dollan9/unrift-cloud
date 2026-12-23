import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isPostgresConfigured } from "@/lib/storage/pg";
import {
  pgAuthenticateToken,
  pgCreateConnection,
  pgCreateOAuthCode,
  pgExchangeOAuthCode,
  pgGetConnection,
  pgGetDesktopDeviceByConnection,
  pgGetOAuthClient,
  pgListConnections,
  pgListDesktopDevices,
  pgRecordActivity,
  pgRefreshWithToken,
  pgRegisterDesktopDevice,
  pgRegisterOAuthClient,
  pgRemoveConnection,
  pgRevokeConnection,
  pgRevokeDesktopDevice,
  pgRotateConnectionToken,
  pgUpdateConnection,
  pgUpdateDesktopDeviceHeartbeat,
} from "@/lib/storage/pg-connections-repo";
import { getHostTemplate } from "./hosts";
import { scopesForProfile, stripProtectedScopes } from "./permissions";
import {
  WorkspaceError,
  type ConnectionCategory,
  type ConnectionMethod,
  type ConnectionRecord,
  type DesktopDeviceRecord,
  type DesktopSyncConfig,
  type OAuthAuthCodeRecord,
  type OAuthClientRecord,
  type PermissionProfile,
  type Principal,
} from "@/lib/workspace/types";

export const FIRST_PARTY_DESKTOP_CLIENT_ID = "unrift-desktop";

export const DEFAULT_DESKTOP_SYNC_CONFIG: DesktopSyncConfig = {
  memory: true,
  knowledge: true,
  rules: true,
  skills: true,
  softwareIntelligence: true,
  projects: true,
  tasks: true,
  decisions: true,
  channels: true,
  checkpoints: true,
  handoffs: true,
  documents: true,
  artifacts: true,
  preferences: true,
};

/** RFC 8252 §7.3 loopback redirect validation for first-party UNRIFT Desktop. */
export function isFirstPartyLoopbackRedirect(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "http:") return false;
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") return false;
    if (parsed.pathname !== "/oauth/callback") return false;
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (!parsed.port) return false;
    const port = Number(parsed.port);
    return Number.isInteger(port) && port >= 1024 && port <= 65535;
  } catch {
    return false;
  }
}

interface ConnectionsData {
  schemaVersion: 1;
  connections: ConnectionRecord[];
  oauthClients: OAuthClientRecord[];
  oauthCodes: OAuthAuthCodeRecord[];
  devices: DesktopDeviceRecord[];
  updatedAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeHashEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function mintToken(prefix: string): string {
  return `${prefix}_${randomBytes(24).toString("base64url")}`;
}

/** Public view of a connection — never exposes hashes or raw tokens. */
export type SafeConnection = Omit<ConnectionRecord, "tokenHash" | "refreshTokenHash">;

export function toSafeConnection(conn: ConnectionRecord): SafeConnection {
  const { tokenHash: _th, refreshTokenHash: _rh, ...rest } = conn;
  return structuredClone(rest);
}

export function connectionToPrincipal(conn: ConnectionRecord): Principal {
  return {
    id: conn.assistantId,
    name: conn.name,
    role: conn.category === "agent" ? "assistant" : "assistant",
    allowedProjectIds: conn.allowedProjectIds === null ? null : [...conn.allowedProjectIds],
    scopes: stripProtectedScopes(conn.scopes),
  };
}

export interface IssuedConnection {
  connection: SafeConnection;
  /** Shown ONCE upon creation or rotation. Never persisted in plaintext. */
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

export class ConnectionsStore {
  private readonly filePath: string | null;
  readonly mode: "postgres" | "file" | "memory" | "ephemeral";
  private data: ConnectionsData;
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(opts: { filePath: string | null; mode: "postgres" | "file" | "memory" | "ephemeral" }) {
    this.filePath = opts.filePath;
    this.mode = opts.mode;
    this.data = {
      schemaVersion: 1,
      connections: [],
      oauthClients: [],
      oauthCodes: [],
      devices: [],
      updatedAt: nowIso(),
    };
  }

  async init(): Promise<void> {
    if (this.mode === "postgres") {
      this.initialized = true;
      return;
    }
    if (this.initialized) return;
    if (this.filePath) {
      try {
        const raw = await readFile(this.filePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<ConnectionsData>;
        this.data = {
          schemaVersion: 1,
          connections: Array.isArray(parsed.connections) ? parsed.connections : [],
          oauthClients: Array.isArray(parsed.oauthClients) ? parsed.oauthClients : [],
          oauthCodes: Array.isArray(parsed.oauthCodes) ? parsed.oauthCodes : [],
          devices: Array.isArray(parsed.devices) ? parsed.devices : [],
          updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso(),
        };
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
          throw new WorkspaceError("STORAGE_ERROR", "Failed to load connections store", 500);
        }
        await this.persist();
      }
    }
    this.initialized = true;
  }

  private async persist(): Promise<void> {
    if (!this.filePath) return;
    this.data.updatedAt = nowIso();
    const target = this.filePath;
    const payload = JSON.stringify(this.data);
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(target), { recursive: true });
      const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
      await rename(tmp, target);
    });
    await this.writeQueue;
  }

  async listConnections(): Promise<SafeConnection[]> {
    if (this.mode === "postgres") return pgListConnections();
    await this.init();
    return this.data.connections
      .slice()
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .map(toSafeConnection);
  }

  async getConnection(id: string): Promise<SafeConnection> {
    if (this.mode === "postgres") return pgGetConnection(id);
    await this.init();
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    return toSafeConnection(conn);
  }

  async createConnection(input: {
    name: string;
    category: ConnectionCategory;
    hostId: string;
    method: ConnectionMethod;
    profile: PermissionProfile;
    customScopes?: string[];
    allowedProjectIds?: string[] | null;
    ttlDays?: number;
  }): Promise<IssuedConnection> {
    if (this.mode === "postgres") return pgCreateConnection(input, FIRST_PARTY_DESKTOP_CLIENT_ID);
    await this.init();
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Connection name is required", 400);
    const tpl = getHostTemplate(input.hostId);
    const scopes = scopesForProfile(input.profile, input.customScopes);
    const accessToken = mintToken("uc");
    const refreshToken = mintToken("ucr");
    const ttlDays = Math.min(365, Math.max(1, input.ttlDays ?? 90));
    const at = nowIso();
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

    const record: ConnectionRecord = {
      id: makeId("con"),
      assistantId: makeId("ast"),
      name,
      category: input.category,
      hostId: input.hostId || "custom",
      hostLabel:
        input.hostId === FIRST_PARTY_DESKTOP_CLIENT_ID
          ? "UNRIFT Desktop"
          : (tpl?.label ?? input.hostId ?? "Custom"),
      method: input.method,
      profile: input.profile,
      scopes,
      allowedProjectIds: input.allowedProjectIds === undefined ? null : input.allowedProjectIds,
      status: "authorized",
      tokenHash: sha256Hex(accessToken),
      tokenPrefix: accessToken.slice(0, 10),
      refreshTokenHash: sha256Hex(refreshToken),
      tokenExpiresAt: expiresAt,
      lastUsedAt: null,
      lastOp: null,
      lastLatencyMs: null,
      requestCount: 0,
      errorCount: 0,
      lastError: null,
      enabled: true,
      revokedAt: null,
      createdAt: at,
      updatedAt: at,
    };

    this.data.connections.push(record);
    await this.persist();
    return {
      connection: toSafeConnection(record),
      accessToken,
      refreshToken,
      expiresAt,
    };
  }

  async updateConnection(
    id: string,
    patch: {
      name?: string;
      profile?: PermissionProfile;
      customScopes?: string[];
      allowedProjectIds?: string[] | null;
      enabled?: boolean;
    },
  ): Promise<SafeConnection> {
    if (this.mode === "postgres") return pgUpdateConnection(id, patch);
    await this.init();
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    if (patch.name !== undefined && patch.name.trim()) conn.name = patch.name.trim();
    if (patch.profile !== undefined) {
      conn.profile = patch.profile;
      conn.scopes = scopesForProfile(patch.profile, patch.customScopes);
    } else if (patch.customScopes !== undefined) {
      conn.profile = "custom";
      conn.scopes = scopesForProfile("custom", patch.customScopes);
    }
    if (patch.allowedProjectIds !== undefined) conn.allowedProjectIds = patch.allowedProjectIds;
    if (patch.enabled !== undefined) {
      conn.enabled = patch.enabled;
      if (!patch.enabled && conn.status !== "revoked") conn.status = "disconnected";
      if (patch.enabled && conn.status === "disconnected") conn.status = "authorized";
    }
    conn.updatedAt = nowIso();
    await this.persist();
    return toSafeConnection(conn);
  }

  async rotateConnectionToken(id: string, ttlDays = 90): Promise<IssuedConnection> {
    if (this.mode === "postgres") return pgRotateConnectionToken(id, ttlDays);
    await this.init();
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    if (conn.status === "revoked") {
      throw new WorkspaceError("CONFLICT", "Revoked connections cannot be rotated; create a new connection", 409);
    }
    const accessToken = mintToken("uc");
    const refreshToken = mintToken("ucr");
    const expiresAt = new Date(Date.now() + Math.min(365, Math.max(1, ttlDays)) * 24 * 60 * 60 * 1000).toISOString();
    conn.tokenHash = sha256Hex(accessToken);
    conn.tokenPrefix = accessToken.slice(0, 10);
    conn.refreshTokenHash = sha256Hex(refreshToken);
    conn.tokenExpiresAt = expiresAt;
    conn.status = "authorized";
    conn.enabled = true;
    conn.updatedAt = nowIso();
    await this.persist();
    return { connection: toSafeConnection(conn), accessToken, refreshToken, expiresAt };
  }

  async revokeConnection(id: string): Promise<SafeConnection> {
    if (this.mode === "postgres") return pgRevokeConnection(id);
    await this.init();
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    conn.status = "revoked";
    conn.enabled = false;
    conn.tokenHash = null;
    conn.refreshTokenHash = null;
    conn.revokedAt = nowIso();
    conn.updatedAt = conn.revokedAt;
    await this.persist();
    return toSafeConnection(conn);
  }

  async removeConnection(id: string): Promise<void> {
    if (this.mode === "postgres") return pgRemoveConnection(id);
    await this.init();
    const idx = this.data.connections.findIndex((c) => c.id === id);
    if (idx === -1) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    this.data.connections.splice(idx, 1);
    await this.persist();
  }

  async authenticateToken(rawToken: string): Promise<{ connection: ConnectionRecord; principal: Principal }> {
    if (this.mode === "postgres") return pgAuthenticateToken(rawToken);
    await this.init();
    if (!rawToken || rawToken.length < 16) {
      throw new WorkspaceError("UNAUTHORIZED", "Invalid bearer token", 401);
    }
    const candidate = sha256Hex(rawToken);
    const match = this.data.connections.find(
      (c) => c.tokenHash && safeHashEqual(c.tokenHash, candidate),
    );
    if (!match) throw new WorkspaceError("UNAUTHORIZED", "Invalid or revoked bearer token", 401);
    if (match.status === "revoked" || !match.enabled) {
      throw new WorkspaceError("UNAUTHORIZED", "Connection is disabled or revoked", 401);
    }
    if (match.tokenExpiresAt && Date.parse(match.tokenExpiresAt) <= Date.now()) {
      throw new WorkspaceError("UNAUTHORIZED", "Access token expired; refresh or rotate credential", 401);
    }
    return { connection: match, principal: connectionToPrincipal(match) };
  }

  async recordActivity(
    connectionId: string,
    op: string,
    latencyMs: number,
    error: string | null = null,
  ): Promise<void> {
    if (this.mode === "postgres") return pgRecordActivity(connectionId, op, latencyMs, error);
    await this.init();
    const conn = this.data.connections.find((c) => c.id === connectionId);
    if (!conn) return;
    const at = nowIso();
    conn.lastUsedAt = at;
    conn.lastOp = op;
    conn.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    conn.requestCount += 1;
    if (error) {
      conn.errorCount += 1;
      conn.lastError = error.slice(0, 240);
    } else {
      conn.lastError = null;
      if (conn.enabled && conn.status !== "revoked") conn.status = "connected";
    }
    conn.updatedAt = at;
    await this.persist();
  }

  async refreshWithToken(rawRefreshToken: string): Promise<IssuedConnection> {
    if (this.mode === "postgres") return pgRefreshWithToken(rawRefreshToken);
    await this.init();
    const candidate = sha256Hex(rawRefreshToken);
    const conn = this.data.connections.find(
      (c) => c.refreshTokenHash && safeHashEqual(c.refreshTokenHash, candidate),
    );
    if (!conn || !conn.enabled || conn.status === "revoked") {
      throw new WorkspaceError("UNAUTHORIZED", "Invalid or revoked refresh token", 401);
    }
    return this.rotateConnectionToken(conn.id, 90);
  }

  // --- OAuth 2.1 Dynamic Client Registration + PKCE S256 ---
  async registerOAuthClient(input: {
    clientName: string;
    redirectUris: string[];
  }): Promise<OAuthClientRecord> {
    if (this.mode === "postgres") return pgRegisterOAuthClient(input);
    await this.init();
    if (!input.redirectUris.length) {
      throw new WorkspaceError("VALIDATION", "At least one redirect_uri is required", 400);
    }
    for (const uri of input.redirectUris) {
      const parsed = new URL(uri);
      const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname);
      if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
        throw new WorkspaceError("VALIDATION", "redirect_uri must use https (or loopback http)", 400);
      }
    }
    const client: OAuthClientRecord = {
      clientId: makeId("cli"),
      clientName: input.clientName.trim() || "External AI Client",
      redirectUris: input.redirectUris,
      grantTypes: ["authorization_code", "refresh_token"],
      createdAt: nowIso(),
    };
    this.data.oauthClients.push(client);
    await this.persist();
    return client;
  }

  async getOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
    if (clientId === FIRST_PARTY_DESKTOP_CLIENT_ID) {
      return {
        clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
        clientName: "UNRIFT Desktop",
        redirectUris: [],
        grantTypes: ["authorization_code", "refresh_token"],
        createdAt: "2026-01-01T00:00:00.000Z",
      };
    }
    if (this.mode === "postgres") return pgGetOAuthClient(clientId);
    await this.init();
    return this.data.oauthClients.find((c) => c.clientId === clientId) ?? null;
  }

  isAllowedRedirectUri(client: OAuthClientRecord, redirectUri: string): boolean {
    if (client.clientId === FIRST_PARTY_DESKTOP_CLIENT_ID) {
      return isFirstPartyLoopbackRedirect(redirectUri);
    }
    return client.redirectUris.includes(redirectUri);
  }

  // --- First-party Desktop Device Registration (deduplicated by installationId) ---
  async listDesktopDevices(): Promise<DesktopDeviceRecord[]> {
    if (this.mode === "postgres") return pgListDesktopDevices();
    await this.init();
    return this.data.devices
      .slice()
      .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
      .map((d) => structuredClone(d));
  }

  async getDesktopDeviceByConnection(connectionId: string): Promise<DesktopDeviceRecord | null> {
    if (this.mode === "postgres") return pgGetDesktopDeviceByConnection(connectionId);
    await this.init();
    const d = this.data.devices.find((x) => x.connectionId === connectionId);
    return d ? structuredClone(d) : null;
  }

  async registerDesktopDevice(input: {
    connectionId: string;
    installationId: string;
    deviceId?: string;
    accountName: string;
    accountEmail: string;
    workspaceId?: string;
    workspaceName?: string;
    name: string;
    platform: string;
    appVersion: string;
    syncConfig?: Partial<DesktopSyncConfig>;
  }): Promise<DesktopDeviceRecord> {
    if (this.mode === "postgres") return pgRegisterDesktopDevice(input, DEFAULT_DESKTOP_SYNC_CONFIG);
    await this.init();
    const installationId = input.installationId.trim();
    if (!installationId || installationId.length > 128) {
      throw new WorkspaceError("VALIDATION", "Valid installationId is required", 400);
    }
    const at = nowIso();
    const mergedConfig: DesktopSyncConfig = {
      ...DEFAULT_DESKTOP_SYNC_CONFIG,
      ...(input.syncConfig ?? {}),
    };
    const existing = this.data.devices.find(
      (d) => d.installationId === installationId || (input.deviceId && d.id === input.deviceId),
    );
    if (existing) {
      // Prevent duplicate device records during retries/reconnections.
      existing.connectionId = input.connectionId;
      existing.accountName = input.accountName;
      existing.accountEmail = input.accountEmail;
      existing.workspaceId = input.workspaceId ?? existing.workspaceId;
      existing.workspaceName = input.workspaceName ?? existing.workspaceName;
      existing.name = input.name.trim() || existing.name;
      existing.platform = input.platform.trim() || existing.platform;
      existing.appVersion = input.appVersion.trim() || existing.appVersion;
      existing.status = "online";
      existing.revokedAt = null;
      existing.syncConfig = input.syncConfig ? mergedConfig : existing.syncConfig;
      existing.lastSeenAt = at;
      existing.updatedAt = at;
      await this.persist();
      return structuredClone(existing);
    }
    const record: DesktopDeviceRecord = {
      id: input.deviceId?.trim() || makeId("dev"),
      installationId,
      connectionId: input.connectionId,
      accountName: input.accountName,
      accountEmail: input.accountEmail,
      workspaceId: input.workspaceId ?? "ws_default",
      workspaceName: input.workspaceName ?? "Default Workspace",
      name: input.name.trim() || "UNRIFT Desktop",
      platform: input.platform.trim() || "linux",
      appVersion: input.appVersion.trim() || "1.0.3",
      status: "online",
      syncConfig: mergedConfig,
      lastSyncSeq: 0,
      lastSyncAt: null,
      lastSeenAt: at,
      revokedAt: null,
      createdAt: at,
      updatedAt: at,
    };
    this.data.devices.push(record);
    await this.persist();
    return structuredClone(record);
  }

  async updateDesktopDeviceHeartbeat(
    connectionId: string,
    patch: {
      lastSyncSeq?: number;
      lastSyncAt?: string;
      syncConfig?: Partial<DesktopSyncConfig>;
      status?: "online" | "offline";
    },
  ): Promise<DesktopDeviceRecord | null> {
    if (this.mode === "postgres") return pgUpdateDesktopDeviceHeartbeat(connectionId, patch);
    await this.init();
    const device = this.data.devices.find((d) => d.connectionId === connectionId);
    if (!device || device.status === "revoked") return null;
    const at = nowIso();
    device.lastSeenAt = at;
    device.updatedAt = at;
    if (patch.status) device.status = patch.status;
    else device.status = "online";
    if (typeof patch.lastSyncSeq === "number") device.lastSyncSeq = patch.lastSyncSeq;
    if (typeof patch.lastSyncAt === "string") device.lastSyncAt = patch.lastSyncAt;
    if (patch.syncConfig) {
      device.syncConfig = { ...device.syncConfig, ...patch.syncConfig };
    }
    await this.persist();
    return structuredClone(device);
  }

  async revokeDesktopDevice(deviceIdOrConnectionId: string): Promise<DesktopDeviceRecord> {
    if (this.mode === "postgres") return pgRevokeDesktopDevice(deviceIdOrConnectionId);
    await this.init();
    const device = this.data.devices.find(
      (d) => d.id === deviceIdOrConnectionId || d.connectionId === deviceIdOrConnectionId,
    );
    if (!device) {
      throw new WorkspaceError("NOT_FOUND", `Device not found: ${deviceIdOrConnectionId}`, 404);
    }
    const at = nowIso();
    device.status = "revoked";
    device.revokedAt = at;
    device.updatedAt = at;
    // Immediately revoke the underlying connection token as well.
    const conn = this.data.connections.find((c) => c.id === device.connectionId);
    if (conn) {
      conn.status = "revoked";
      conn.enabled = false;
      conn.tokenHash = null;
      conn.refreshTokenHash = null;
      conn.revokedAt = at;
      conn.updatedAt = at;
    }
    await this.persist();
    return structuredClone(device);
  }

  async createOAuthCode(input: {
    clientId: string;
    connectionId: string;
    redirectUri: string;
    codeChallenge: string;
    scopes: string[];
  }): Promise<string> {
    if (this.mode === "postgres") return pgCreateOAuthCode(input);
    await this.init();
    const rawCode = mintToken("uc_code");
    this.data.oauthCodes.push({
      codeHash: sha256Hex(rawCode),
      clientId: input.clientId,
      connectionId: input.connectionId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      scopes: input.scopes,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      used: false,
    });
    await this.persist();
    return rawCode;
  }

  private redirectUrisMatch(expected: string, actual: string): boolean {
    if (expected === actual) return true;
    try {
      const a = new URL(expected);
      const b = new URL(actual);
      const isLoopback = (h: string) => h === "127.0.0.1" || h === "localhost";
      return (
        a.protocol === "http:" &&
        b.protocol === "http:" &&
        isLoopback(a.hostname) &&
        isLoopback(b.hostname) &&
        a.port === b.port &&
        a.pathname === b.pathname &&
        a.search === b.search &&
        a.hash === b.hash
      );
    } catch {
      return false;
    }
  }

  async exchangeOAuthCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<IssuedConnection> {
    if (this.mode === "postgres") return pgExchangeOAuthCode(input);
    await this.init();
    const codeHash = sha256Hex(input.code);
    const rec = this.data.oauthCodes.find((c) => safeHashEqual(c.codeHash, codeHash));
    if (!rec || rec.used || Date.parse(rec.expiresAt) <= Date.now()) {
      throw new WorkspaceError("UNAUTHORIZED", "Authorization code invalid or expired", 401);
    }
    if (rec.clientId !== input.clientId || !this.redirectUrisMatch(rec.redirectUri, input.redirectUri)) {
      throw new WorkspaceError("UNAUTHORIZED", "OAuth client or redirect_uri mismatch", 401);
    }
    const derived = createHash("sha256").update(input.codeVerifier).digest("base64url");
    if (!safeHashEqual(derived, rec.codeChallenge)) {
      throw new WorkspaceError("UNAUTHORIZED", "PKCE S256 verification failed", 401);
    }
    rec.used = true;
    await this.persist();
    return this.rotateConnectionToken(rec.connectionId, 90);
  }
}

const g = globalThis as typeof globalThis & {
  __unriftConnectionsStore?: ConnectionsStore;
};

export function getConnectionsStore(): ConnectionsStore {
  if (g.__unriftConnectionsStore) return g.__unriftConnectionsStore;
  const configuredDir = process.env.UNRIFT_WORKSPACE_DIR?.trim();
  const mode = (process.env.UNRIFT_ADAPTER || "").trim().toLowerCase();
  if (configuredDir) {
    g.__unriftConnectionsStore = new ConnectionsStore({
      filePath: join(configuredDir, "connections.json"),
      mode: "file",
    });
  } else if (mode === "mock") {
    g.__unriftConnectionsStore = new ConnectionsStore({ filePath: null, mode: "memory" });
  } else if (isPostgresConfigured()) {
    g.__unriftConnectionsStore = new ConnectionsStore({ filePath: null, mode: "postgres" });
  } else if (process.env.VERCEL && process.env.UNRIFT_ALLOW_EPHEMERAL !== "1") {
    throw new WorkspaceError(
      "STORAGE_UNAVAILABLE",
      "Durable PostgreSQL DATABASE_URL is not configured in production. Refusing to silently store device tokens in ephemeral /tmp.",
      503,
    );
  } else if (process.env.VERCEL) {
    g.__unriftConnectionsStore = new ConnectionsStore({
      filePath: "/tmp/unrift-workspace/connections.json",
      mode: "ephemeral",
    });
  } else {
    g.__unriftConnectionsStore = new ConnectionsStore({
      filePath: join(process.cwd(), ".unrift-workspace", "connections.json"),
      mode: "file",
    });
  }
  return g.__unriftConnectionsStore;
}

export function resetConnectionsStoreForTests(store?: ConnectionsStore): void {
  if (store) g.__unriftConnectionsStore = store;
  else delete g.__unriftConnectionsStore;
}
