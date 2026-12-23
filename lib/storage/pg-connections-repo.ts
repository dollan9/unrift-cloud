import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { pgQuery, pgTransaction } from "./pg";
import { DEFAULT_WORKSPACE_ID } from "./pg-sync-repo";
import type {
  ConnectionCategory,
  ConnectionMethod,
  ConnectionRecord,
  ConnectionState,
  DesktopDeviceRecord,
  DesktopSyncConfig,
  OAuthClientRecord,
  PermissionProfile,
  Principal,
} from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";
import { getHostTemplate } from "@/lib/connections/hosts";
import { scopesForProfile, stripProtectedScopes } from "@/lib/connections/permissions";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeHashEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function mintToken(prefix: string): string {
  return `${prefix}_${randomBytes(24).toString("base64url")}`;
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : String(d);
}

interface PgConnectionRow {
  id: string;
  workspace_id: string;
  assistant_id: string;
  name: string;
  category: ConnectionCategory;
  host_id: string;
  host_label: string;
  method: ConnectionMethod;
  profile: PermissionProfile;
  scopes: string[];
  allowed_project_ids: string[] | null;
  status: ConnectionState;
  token_hash: string | null;
  token_prefix: string | null;
  refresh_token_hash: string | null;
  token_expires_at: Date | null;
  last_used_at: Date | null;
  last_op: string | null;
  last_latency_ms: number | null;
  request_count: number;
  error_count: number;
  last_error: string | null;
  enabled: boolean;
  revoked_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface PgDeviceRow {
  id: string;
  workspace_id: string;
  installation_id: string;
  connection_id: string;
  account_name: string;
  account_email: string;
  workspace_name: string;
  name: string;
  platform: string;
  app_version: string;
  status: "online" | "offline" | "revoked";
  sync_config: DesktopSyncConfig;
  last_sync_seq: string | number;
  last_sync_at: Date | null;
  last_seen_at: Date;
  revoked_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function mapConnectionRow(r: PgConnectionRow): ConnectionRecord {
  return {
    id: r.id,
    assistantId: r.assistant_id,
    name: r.name,
    category: r.category,
    hostId: r.host_id,
    hostLabel: r.host_label,
    method: r.method,
    profile: r.profile,
    scopes: Array.isArray(r.scopes) ? r.scopes : [],
    allowedProjectIds: Array.isArray(r.allowed_project_ids) ? r.allowed_project_ids : null,
    status: r.status,
    tokenHash: r.token_hash,
    tokenPrefix: r.token_prefix,
    refreshTokenHash: r.refresh_token_hash,
    tokenExpiresAt: toIso(r.token_expires_at),
    lastUsedAt: toIso(r.last_used_at),
    lastOp: r.last_op,
    lastLatencyMs: r.last_latency_ms,
    requestCount: r.request_count,
    errorCount: r.error_count,
    lastError: r.last_error,
    enabled: r.enabled,
    revokedAt: toIso(r.revoked_at),
    createdAt: toIso(r.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(r.updated_at) ?? new Date().toISOString(),
  };
}

function mapDeviceRow(r: PgDeviceRow): DesktopDeviceRecord {
  return {
    id: r.id,
    installationId: r.installation_id,
    connectionId: r.connection_id,
    accountName: r.account_name,
    accountEmail: r.account_email,
    workspaceId: r.workspace_id,
    workspaceName: r.workspace_name,
    name: r.name,
    platform: r.platform,
    appVersion: r.app_version,
    status: r.status,
    syncConfig: r.sync_config,
    lastSyncSeq: Number(r.last_sync_seq ?? 0),
    lastSyncAt: toIso(r.last_sync_at),
    lastSeenAt: toIso(r.last_seen_at) ?? new Date().toISOString(),
    revokedAt: toIso(r.revoked_at),
    createdAt: toIso(r.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(r.updated_at) ?? new Date().toISOString(),
  };
}

function toSafe(c: ConnectionRecord) {
  const { tokenHash: _th, refreshTokenHash: _rh, ...rest } = c;
  return rest;
}

export async function pgListConnections(workspaceId = DEFAULT_WORKSPACE_ID) {
  const res = await pgQuery<PgConnectionRow>(
    `SELECT * FROM connections WHERE workspace_id = $1 ORDER BY updated_at DESC`,
    [workspaceId],
  );
  return res.rows.map(mapConnectionRow).map(toSafe);
}

export async function pgGetConnection(id: string, workspaceId = DEFAULT_WORKSPACE_ID) {
  const res = await pgQuery<PgConnectionRow>(
    `SELECT * FROM connections WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
    [workspaceId, id],
  );
  const row = res.rows[0];
  if (!row) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
  return toSafe(mapConnectionRow(row));
}

export async function pgCreateConnection(
  input: {
    name: string;
    category: ConnectionCategory;
    hostId: string;
    method: ConnectionMethod;
    profile: PermissionProfile;
    customScopes?: string[];
    allowedProjectIds?: string[] | null;
    ttlDays?: number;
  },
  firstPartyClientId: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
) {
  const name = input.name.trim();
  if (!name) throw new WorkspaceError("VALIDATION", "Connection name is required", 400);
  const tpl = getHostTemplate(input.hostId);
  const scopes = scopesForProfile(input.profile, input.customScopes);
  const accessToken = mintToken("uc");
  const refreshToken = mintToken("ucr");
  const ttlDays = Math.min(365, Math.max(1, input.ttlDays ?? 90));
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  const id = makeId("con");
  const assistantId = makeId("ast");
  const hostId = input.hostId || "custom";
  const hostLabel =
    hostId === firstPartyClientId ? "UNRIFT Desktop" : (tpl?.label ?? hostId ?? "Custom");
  const allowedProjectIds = input.allowedProjectIds === undefined ? null : input.allowedProjectIds;

  const res = await pgQuery<PgConnectionRow>(
    `INSERT INTO connections (
       id, workspace_id, assistant_id, name, category, host_id, host_label, method, profile,
       scopes, allowed_project_ids, status, token_hash, token_prefix, refresh_token_hash,
       token_expires_at, enabled, created_at, updated_at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,'authorized',$12,$13,$14,$15,TRUE,NOW(),NOW())
     RETURNING *`,
    [
      id,
      workspaceId,
      assistantId,
      name,
      input.category,
      hostId,
      hostLabel,
      input.method,
      input.profile,
      JSON.stringify(scopes),
      allowedProjectIds === null ? null : JSON.stringify(allowedProjectIds),
      sha256Hex(accessToken),
      accessToken.slice(0, 10),
      sha256Hex(refreshToken),
      expiresAt,
    ],
  );
  const rec = mapConnectionRow(res.rows[0]!);
  return { connection: toSafe(rec), accessToken, refreshToken, expiresAt };
}

export async function pgUpdateConnection(
  id: string,
  patch: {
    name?: string;
    profile?: PermissionProfile;
    customScopes?: string[];
    allowedProjectIds?: string[] | null;
    enabled?: boolean;
  },
  workspaceId = DEFAULT_WORKSPACE_ID,
) {
  return pgTransaction(async (client) => {
    const res = await client.query<PgConnectionRow>(
      `SELECT * FROM connections WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, id],
    );
    const row = res.rows[0];
    if (!row) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    const conn = mapConnectionRow(row);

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

    const updated = await client.query<PgConnectionRow>(
      `UPDATE connections
       SET name = $3, profile = $4, scopes = $5::jsonb, allowed_project_ids = $6::jsonb,
           enabled = $7, status = $8, updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2
       RETURNING *`,
      [
        workspaceId,
        id,
        conn.name,
        conn.profile,
        JSON.stringify(conn.scopes),
        conn.allowedProjectIds === null ? null : JSON.stringify(conn.allowedProjectIds),
        conn.enabled,
        conn.status,
      ],
    );
    return toSafe(mapConnectionRow(updated.rows[0]!));
  });
}

export async function pgRotateConnectionToken(
  id: string,
  ttlDays = 90,
  workspaceId = DEFAULT_WORKSPACE_ID,
) {
  return pgTransaction(async (client) => {
    const res = await client.query<PgConnectionRow>(
      `SELECT * FROM connections WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, id],
    );
    const row = res.rows[0];
    if (!row) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
    if (row.status === "revoked") {
      throw new WorkspaceError("CONFLICT", "Revoked connections cannot be rotated; create a new connection", 409);
    }
    const accessToken = mintToken("uc");
    const refreshToken = mintToken("ucr");
    const expiresAt = new Date(
      Date.now() + Math.min(365, Math.max(1, ttlDays)) * 24 * 60 * 60 * 1000,
    ).toISOString();

    const updated = await client.query<PgConnectionRow>(
      `UPDATE connections
       SET token_hash = $3, token_prefix = $4, refresh_token_hash = $5,
           token_expires_at = $6, status = 'authorized', enabled = TRUE, updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2
       RETURNING *`,
      [
        workspaceId,
        id,
        sha256Hex(accessToken),
        accessToken.slice(0, 10),
        sha256Hex(refreshToken),
        expiresAt,
      ],
    );
    return {
      connection: toSafe(mapConnectionRow(updated.rows[0]!)),
      accessToken,
      refreshToken,
      expiresAt,
    };
  });
}

export async function pgRevokeConnection(id: string, workspaceId = DEFAULT_WORKSPACE_ID) {
  const res = await pgQuery<PgConnectionRow>(
    `UPDATE connections
     SET status = 'revoked', enabled = FALSE, token_hash = NULL, refresh_token_hash = NULL,
         revoked_at = NOW(), updated_at = NOW()
     WHERE workspace_id = $1 AND id = $2
     RETURNING *`,
    [workspaceId, id],
  );
  const row = res.rows[0];
  if (!row) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
  return toSafe(mapConnectionRow(row));
}

export async function pgRemoveConnection(id: string, workspaceId = DEFAULT_WORKSPACE_ID): Promise<void> {
  const res = await pgQuery(
    `DELETE FROM connections WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, id],
  );
  if (!res.rowCount) throw new WorkspaceError("NOT_FOUND", `Connection not found: ${id}`, 404);
}

export async function pgAuthenticateToken(
  rawToken: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<{ connection: ConnectionRecord; principal: Principal }> {
  if (!rawToken || rawToken.length < 16) {
    throw new WorkspaceError("UNAUTHORIZED", "Invalid bearer token", 401);
  }
  const candidate = sha256Hex(rawToken);
  const res = await pgQuery<PgConnectionRow>(
    `SELECT * FROM connections WHERE workspace_id = $1 AND token_hash = $2 LIMIT 1`,
    [workspaceId, candidate],
  );
  const row = res.rows[0];
  if (!row || !row.token_hash || !safeHashEqual(row.token_hash, candidate)) {
    throw new WorkspaceError("UNAUTHORIZED", "Invalid or revoked bearer token", 401);
  }
  const match = mapConnectionRow(row);
  if (match.status === "revoked" || !match.enabled) {
    throw new WorkspaceError("UNAUTHORIZED", "Connection is disabled or revoked", 401);
  }
  if (match.tokenExpiresAt && Date.parse(match.tokenExpiresAt) <= Date.now()) {
    throw new WorkspaceError("UNAUTHORIZED", "Access token expired; refresh or rotate credential", 401);
  }
  return {
    connection: match,
    principal: {
      id: match.assistantId,
      name: match.name,
      role: "assistant",
      allowedProjectIds: match.allowedProjectIds === null ? null : [...match.allowedProjectIds],
      scopes: stripProtectedScopes(match.scopes),
    },
  };
}

export async function pgRecordActivity(
  connectionId: string,
  op: string,
  latencyMs: number,
  error: string | null = null,
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<void> {
  const safeLatency = Math.max(0, Math.round(latencyMs));
  const safeErr = error ? error.slice(0, 240) : null;
  await pgQuery(
    `UPDATE connections
     SET last_used_at = NOW(),
         last_op = $3,
         last_latency_ms = $4,
         request_count = request_count + 1,
         error_count = error_count + CASE WHEN $5::text IS NOT NULL THEN 1 ELSE 0 END,
         last_error = $5,
         status = CASE WHEN $5::text IS NULL AND enabled AND status <> 'revoked' THEN 'connected' ELSE status END,
         updated_at = NOW()
     WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, connectionId, op, safeLatency, safeErr],
  );
}

export async function pgRefreshWithToken(rawRefreshToken: string, workspaceId = DEFAULT_WORKSPACE_ID) {
  const candidate = sha256Hex(rawRefreshToken);
  return pgTransaction(async (client) => {
    const res = await client.query<PgConnectionRow>(
      `SELECT * FROM connections WHERE workspace_id = $1 AND refresh_token_hash = $2 FOR UPDATE`,
      [workspaceId, candidate],
    );
    const row = res.rows[0];
    if (
      !row ||
      !row.refresh_token_hash ||
      !safeHashEqual(row.refresh_token_hash, candidate) ||
      !row.enabled ||
      row.status === "revoked"
    ) {
      throw new WorkspaceError("UNAUTHORIZED", "Invalid or revoked refresh token", 401);
    }
    const accessToken = mintToken("uc");
    const refreshToken = mintToken("ucr");
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const updated = await client.query<PgConnectionRow>(
      `UPDATE connections
       SET token_hash = $3, token_prefix = $4, refresh_token_hash = $5,
           token_expires_at = $6, status = 'authorized', enabled = TRUE, updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2
       RETURNING *`,
      [
        workspaceId,
        row.id,
        sha256Hex(accessToken),
        accessToken.slice(0, 10),
        sha256Hex(refreshToken),
        expiresAt,
      ],
    );
    return {
      connection: toSafe(mapConnectionRow(updated.rows[0]!)),
      accessToken,
      refreshToken,
      expiresAt,
    };
  });
}

export async function pgRegisterOAuthClient(input: {
  clientName: string;
  redirectUris: string[];
}): Promise<OAuthClientRecord> {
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
  const clientId = makeId("cli");
  const clientName = input.clientName.trim() || "External AI Client";
  const grantTypes = ["authorization_code", "refresh_token"];
  const res = await pgQuery<{
    client_id: string;
    client_name: string;
    redirect_uris: string[];
    grant_types: string[];
    created_at: Date;
  }>(
    `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, grant_types, created_at)
     VALUES ($1,$2,$3::jsonb,$4::jsonb,NOW())
     RETURNING *`,
    [clientId, clientName, JSON.stringify(input.redirectUris), JSON.stringify(grantTypes)],
  );
  const r = res.rows[0]!;
  return {
    clientId: r.client_id,
    clientName: r.client_name,
    redirectUris: r.redirect_uris,
    grantTypes: r.grant_types,
    createdAt: r.created_at.toISOString(),
  };
}

export async function pgGetOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
  const res = await pgQuery<{
    client_id: string;
    client_name: string;
    redirect_uris: string[];
    grant_types: string[];
    created_at: Date;
  }>(`SELECT * FROM oauth_clients WHERE client_id = $1 LIMIT 1`, [clientId]);
  const r = res.rows[0];
  if (!r) return null;
  return {
    clientId: r.client_id,
    clientName: r.client_name,
    redirectUris: r.redirect_uris,
    grantTypes: r.grant_types,
    createdAt: r.created_at.toISOString(),
  };
}

export async function pgCreateOAuthCode(input: {
  clientId: string;
  connectionId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
}): Promise<string> {
  const rawCode = mintToken("uc_code");
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
  await pgQuery(
    `INSERT INTO oauth_codes
       (code_hash, client_id, connection_id, redirect_uri, code_challenge, code_challenge_method, scopes, expires_at, used, created_at)
     VALUES ($1,$2,$3,$4,$5,'S256',$6::jsonb,$7,FALSE,NOW())`,
    [
      sha256Hex(rawCode),
      input.clientId,
      input.connectionId,
      input.redirectUri,
      input.codeChallenge,
      JSON.stringify(input.scopes),
      expiresAt,
    ],
  );
  return rawCode;
}

function redirectUrisMatch(expected: string, actual: string): boolean {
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

/**
 * Atomic single-use OAuth 2.1 PKCE S256 authorization code exchange under row-level `FOR UPDATE`.
 * Resistant to concurrent replay attacks across multiple serverless instances.
 */
export async function pgExchangeOAuthCode(
  input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  },
  workspaceId = DEFAULT_WORKSPACE_ID,
) {
  const codeHash = sha256Hex(input.code);
  return pgTransaction(async (client) => {
    const res = await client.query<{
      code_hash: string;
      client_id: string;
      connection_id: string;
      redirect_uri: string;
      code_challenge: string;
      expires_at: Date;
      used: boolean;
    }>(
      `SELECT code_hash, client_id, connection_id, redirect_uri, code_challenge, expires_at, used
       FROM oauth_codes
       WHERE code_hash = $1
       FOR UPDATE`,
      [codeHash],
    );
    const rec = res.rows[0];
    if (!rec || rec.used || rec.expires_at.getTime() <= Date.now()) {
      throw new WorkspaceError("UNAUTHORIZED", "Authorization code invalid or expired", 401);
    }
    if (rec.client_id !== input.clientId || !redirectUrisMatch(rec.redirect_uri, input.redirectUri)) {
      throw new WorkspaceError("UNAUTHORIZED", "OAuth client or redirect_uri mismatch", 401);
    }
    const derived = createHash("sha256").update(input.codeVerifier).digest("base64url");
    if (!safeHashEqual(derived, rec.code_challenge)) {
      throw new WorkspaceError("UNAUTHORIZED", "PKCE S256 verification failed", 401);
    }

    await client.query(`UPDATE oauth_codes SET used = TRUE WHERE code_hash = $1`, [codeHash]);

    const connRes = await client.query<PgConnectionRow>(
      `SELECT * FROM connections WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, rec.connection_id],
    );
    const conn = connRes.rows[0];
    if (!conn || conn.status === "revoked") {
      throw new WorkspaceError("UNAUTHORIZED", "Connection revoked or missing", 401);
    }

    const accessToken = mintToken("uc");
    const refreshToken = mintToken("ucr");
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const updated = await client.query<PgConnectionRow>(
      `UPDATE connections
       SET token_hash = $3, token_prefix = $4, refresh_token_hash = $5,
           token_expires_at = $6, status = 'authorized', enabled = TRUE, updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2
       RETURNING *`,
      [
        workspaceId,
        conn.id,
        sha256Hex(accessToken),
        accessToken.slice(0, 10),
        sha256Hex(refreshToken),
        expiresAt,
      ],
    );
    return {
      connection: toSafe(mapConnectionRow(updated.rows[0]!)),
      accessToken,
      refreshToken,
      expiresAt,
    };
  });
}

export async function pgListDesktopDevices(workspaceId = DEFAULT_WORKSPACE_ID): Promise<DesktopDeviceRecord[]> {
  const res = await pgQuery<PgDeviceRow>(
    `SELECT * FROM desktop_devices WHERE workspace_id = $1 ORDER BY last_seen_at DESC`,
    [workspaceId],
  );
  return res.rows.map(mapDeviceRow);
}

export async function pgGetDesktopDeviceByConnection(
  connectionId: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<DesktopDeviceRecord | null> {
  const res = await pgQuery<PgDeviceRow>(
    `SELECT * FROM desktop_devices WHERE workspace_id = $1 AND connection_id = $2 LIMIT 1`,
    [workspaceId, connectionId],
  );
  return res.rows[0] ? mapDeviceRow(res.rows[0]) : null;
}

export async function pgRegisterDesktopDevice(
  input: {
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
  },
  defaultSyncConfig: DesktopSyncConfig,
): Promise<DesktopDeviceRecord> {
  const installationId = input.installationId.trim();
  if (!installationId || installationId.length > 128) {
    throw new WorkspaceError("VALIDATION", "Valid installationId is required", 400);
  }
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const mergedConfig: DesktopSyncConfig = {
    ...defaultSyncConfig,
    ...(input.syncConfig ?? {}),
  };
  const deviceId = input.deviceId?.trim() || makeId("dev");
  const res = await pgQuery<PgDeviceRow>(
    `INSERT INTO desktop_devices (
       id, workspace_id, installation_id, connection_id, account_name, account_email, workspace_name,
       name, platform, app_version, status, sync_config, last_sync_seq, last_sync_at, last_seen_at,
       revoked_at, created_at, updated_at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'online',$11::jsonb,0,NULL,NOW(),NULL,NOW(),NOW())
     ON CONFLICT (installation_id)
     DO UPDATE SET
       connection_id = EXCLUDED.connection_id,
       account_name = EXCLUDED.account_name,
       account_email = EXCLUDED.account_email,
       workspace_name = COALESCE(NULLIF(EXCLUDED.workspace_name, ''), desktop_devices.workspace_name),
       name = COALESCE(NULLIF(EXCLUDED.name, ''), desktop_devices.name),
       platform = COALESCE(NULLIF(EXCLUDED.platform, ''), desktop_devices.platform),
       app_version = COALESCE(NULLIF(EXCLUDED.app_version, ''), desktop_devices.app_version),
       status = 'online',
       revoked_at = NULL,
       sync_config = CASE WHEN $12::boolean THEN EXCLUDED.sync_config ELSE desktop_devices.sync_config END,
       last_seen_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [
      deviceId,
      wsId,
      installationId,
      input.connectionId,
      input.accountName,
      input.accountEmail,
      input.workspaceName ?? "Default Workspace",
      input.name.trim() || "UNRIFT Desktop",
      input.platform.trim() || "linux",
      input.appVersion.trim() || "1.0.5",
      JSON.stringify(mergedConfig),
      Boolean(input.syncConfig),
    ],
  );
  return mapDeviceRow(res.rows[0]!);
}

export async function pgUpdateDesktopDeviceHeartbeat(
  connectionId: string,
  patch: {
    lastSyncSeq?: number;
    lastSyncAt?: string;
    syncConfig?: Partial<DesktopSyncConfig>;
    status?: "online" | "offline";
  },
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<DesktopDeviceRecord | null> {
  return pgTransaction(async (client) => {
    const res = await client.query<PgDeviceRow>(
      `SELECT * FROM desktop_devices WHERE workspace_id = $1 AND connection_id = $2 FOR UPDATE`,
      [workspaceId, connectionId],
    );
    const row = res.rows[0];
    if (!row || row.status === "revoked") return null;
    const nextStatus = patch.status ?? "online";
    const nextSeq = typeof patch.lastSyncSeq === "number" ? patch.lastSyncSeq : Number(row.last_sync_seq ?? 0);
    const nextSyncAt = typeof patch.lastSyncAt === "string" ? patch.lastSyncAt : toIso(row.last_sync_at);
    const nextConfig = patch.syncConfig ? { ...row.sync_config, ...patch.syncConfig } : row.sync_config;

    const updated = await client.query<PgDeviceRow>(
      `UPDATE desktop_devices
       SET status = $3, last_sync_seq = $4, last_sync_at = $5, sync_config = $6::jsonb,
           last_seen_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2
       RETURNING *`,
      [row.id, workspaceId, nextStatus, nextSeq, nextSyncAt, JSON.stringify(nextConfig)],
    );
    return mapDeviceRow(updated.rows[0]!);
  });
}

export async function pgRevokeDesktopDevice(
  deviceIdOrConnectionId: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<DesktopDeviceRecord> {
  return pgTransaction(async (client) => {
    const res = await client.query<PgDeviceRow>(
      `SELECT * FROM desktop_devices
       WHERE workspace_id = $1 AND (id = $2 OR connection_id = $2)
       FOR UPDATE`,
      [workspaceId, deviceIdOrConnectionId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new WorkspaceError("NOT_FOUND", `Device not found: ${deviceIdOrConnectionId}`, 404);
    }
    const updatedDevice = await client.query<PgDeviceRow>(
      `UPDATE desktop_devices
       SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [row.id],
    );
    await client.query(
      `UPDATE connections
       SET status = 'revoked', enabled = FALSE, token_hash = NULL, refresh_token_hash = NULL,
           revoked_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [row.connection_id],
    );
    return mapDeviceRow(updatedDevice.rows[0]!);
  });
}
