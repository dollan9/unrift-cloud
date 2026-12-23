import { randomBytes } from "node:crypto";
import { getConnectionsStore } from "@/lib/connections/store";
import { scopesForProfile, stripProtectedScopes } from "@/lib/connections/permissions";
import { isPostgresConfigured, pgQuery } from "@/lib/storage/pg";
import { redactSecrets, sha256Hex } from "@/lib/workspace/security";
import type { PermissionProfile } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";
import { getAgentPlatform, normalizePlatformId } from "./providers";
import type {
  AgentAccessRequest,
  AgentActivityEvent,
  AgentAuthState,
  AgentBrowserSessionRecord,
  AgentCapabilities,
  AgentConnectionState,
  AgentExecutionInstance,
  AgentMessageKind,
  AgentMessageRecord,
  AgentPlatformId,
  AgentPrivateMemory,
  AgentProviderId,
  AgentRecord,
  ProvisionedAgentResult,
} from "./types";

export const DEFAULT_WS = "ws_default";

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : String(d);
}

function nowIso(): string {
  return new Date().toISOString();
}

function sanitizeAvatarUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/agents/") || trimmed.startsWith("/brands/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

interface MemoryAvatar {
  bytes: Buffer;
  mime: string;
}

interface AgentsMemoryState {
  agents: Map<string, AgentRecord>;
  avatars: Map<string, MemoryAvatar>;
  browserSessions: Map<string, AgentBrowserSessionRecord & { tokenHash: string }>;
  executions: Map<string, AgentExecutionInstance>;
  memories: Map<string, AgentPrivateMemory>;
  activity: AgentActivityEvent[];
  messages: Map<string, AgentMessageRecord>;
  requests: Map<string, AgentAccessRequest>;
}

function createMemoryState(): AgentsMemoryState {
  return {
    agents: new Map(),
    avatars: new Map(),
    browserSessions: new Map(),
    executions: new Map(),
    memories: new Map(),
    activity: [],
    messages: new Map(),
    requests: new Map(),
  };
}

function mapPgAgent(r: Record<string, unknown>): AgentRecord {
  const platformId = normalizePlatformId(String(r.platform_id ?? "custom-agent"));
  const descriptor = getAgentPlatform(platformId);
  const rawCaps = (r.capability_profile && typeof r.capability_profile === "object"
    ? r.capability_profile
    : {}) as Partial<AgentCapabilities>;
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    connectionId: (r.connection_id as string | null) ?? null,
    assistantId: (r.assistant_id as string | null) ?? null,
    name: String(r.name),
    providerId: String(r.provider_id ?? descriptor.providerId) as AgentProviderId,
    providerName: String(r.provider_name ?? descriptor.providerName),
    platformId,
    platformLabel: String(r.platform_label ?? descriptor.label),
    externalAgentId: (r.external_agent_id as string | null) ?? null,
    modelName: (r.model_name as string | null) ?? null,
    role: String(r.role ?? "Autonomous Agent"),
    description: String(r.description ?? ""),
    avatarUrl: (r.avatar_url as string | null) ?? null,
    hasCustomAvatar: Boolean(r.has_custom_avatar),
    permissionProfile: String(r.permission_profile ?? "collaborator") as PermissionProfile,
    scopes: Array.isArray(r.scopes) ? r.scopes.map(String) : [],
    allowedProjectIds: Array.isArray(r.allowed_project_ids) ? r.allowed_project_ids.map(String) : null,
    capabilityProfile: { ...descriptor.defaultCapabilities, ...rawCaps },
    authState: String(r.auth_state ?? "authorized") as AgentAuthState,
    connectionState: String(r.connection_state ?? "registered") as AgentConnectionState,
    currentTaskId: (r.current_task_id as string | null) ?? null,
    lastActivityAt: toIso(r.last_activity_at as Date | string | null),
    revokedAt: toIso(r.revoked_at as Date | string | null),
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
    updatedAt: toIso(r.updated_at as Date | string) ?? nowIso(),
  };
}

function mapPgBrowserSession(r: Record<string, unknown>): AgentBrowserSessionRecord {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    agentId: String(r.agent_id),
    connectionId: (r.connection_id as string | null) ?? null,
    scopes: Array.isArray(r.scopes) ? r.scopes.map(String) : [],
    expiresAt: toIso(r.expires_at as Date | string) ?? nowIso(),
    revokedAt: toIso(r.revoked_at as Date | string | null),
    lastSeenAt: toIso(r.last_seen_at as Date | string) ?? nowIso(),
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
  };
}

function mapPgExecution(r: Record<string, unknown>): AgentExecutionInstance {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    agentId: String(r.agent_id),
    taskId: (r.task_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    status: String(r.status ?? "unknown") as AgentExecutionInstance["status"],
    summary: String(r.summary ?? ""),
    checkpointId: (r.checkpoint_id as string | null) ?? null,
    startedAt: toIso(r.started_at as Date | string) ?? nowIso(),
    endedAt: toIso(r.ended_at as Date | string | null),
    lastHeartbeatAt: toIso(r.last_heartbeat_at as Date | string) ?? nowIso(),
  };
}

function mapPgMemory(r: Record<string, unknown>): AgentPrivateMemory {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    agentId: String(r.agent_id),
    projectId: (r.project_id as string | null) ?? null,
    title: String(r.title),
    content: String(r.content),
    category: String(r.category ?? "working_note"),
    tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
    promotedIntelligenceId: (r.promoted_intelligence_id as string | null) ?? null,
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
    updatedAt: toIso(r.updated_at as Date | string) ?? nowIso(),
  };
}

function mapPgActivity(r: Record<string, unknown>): AgentActivityEvent {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    agentId: String(r.agent_id),
    executionId: (r.execution_id as string | null) ?? null,
    eventType: String(r.event_type),
    action: String(r.action),
    resourceType: (r.resource_type as string | null) ?? null,
    resourceId: (r.resource_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    outcome: String(r.outcome ?? "ok") as AgentActivityEvent["outcome"],
    detail: String(r.detail ?? ""),
    metadata: (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Record<string, unknown>,
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
  };
}

function mapPgMessage(r: Record<string, unknown>): AgentMessageRecord {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    fromAgentId: (r.from_agent_id as string | null) ?? null,
    fromName: String(r.from_name ?? "Owner"),
    toAgentId: (r.to_agent_id as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    taskId: (r.task_id as string | null) ?? null,
    handoffId: (r.handoff_id as string | null) ?? null,
    kind: String(r.kind ?? "message") as AgentMessageKind,
    subject: String(r.subject ?? ""),
    body: String(r.body ?? ""),
    status: String(r.status ?? "open") as AgentMessageRecord["status"],
    payload: (r.payload && typeof r.payload === "object" ? r.payload : {}) as Record<string, unknown>,
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
    updatedAt: toIso(r.updated_at as Date | string) ?? nowIso(),
  };
}

function mapPgRequest(r: Record<string, unknown>): AgentAccessRequest {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    requestedName: String(r.requested_name),
    providerId: String(r.provider_id ?? "custom") as AgentProviderId,
    platformId: normalizePlatformId(String(r.platform_id ?? "custom-agent")),
    externalAgentId: (r.external_agent_id as string | null) ?? null,
    role: String(r.role ?? "Autonomous Agent"),
    description: String(r.description ?? ""),
    requestedProfile: String(r.requested_profile ?? "collaborator") as PermissionProfile,
    requestedScopes: Array.isArray(r.requested_scopes) ? r.requested_scopes.map(String) : [],
    requestedProjectIds: Array.isArray(r.requested_project_ids)
      ? r.requested_project_ids.map(String)
      : null,
    callbackInfo: (r.callback_info as string | null) ?? null,
    status: String(r.status ?? "pending") as AgentAccessRequest["status"],
    approvedAgentId: (r.approved_agent_id as string | null) ?? null,
    decidedAt: toIso(r.decided_at as Date | string | null),
    expiresAt: toIso(r.expires_at as Date | string) ?? nowIso(),
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
  };
}

const AGENT_SELECT_COLS = `
  id, workspace_id, connection_id, assistant_id, name, provider_id, provider_name,
  platform_id, platform_label, external_agent_id, model_name, role, description,
  avatar_url, (avatar_data IS NOT NULL) AS has_custom_avatar, permission_profile,
  scopes, allowed_project_ids, capability_profile, auth_state, connection_state,
  current_task_id, last_activity_at, revoked_at, created_at, updated_at
`;

export class AgentsStore {
  readonly mode: "postgres" | "memory";
  private mem: AgentsMemoryState;

  constructor(forceMemory = false) {
    this.mode = !forceMemory && isPostgresConfigured() ? "postgres" : "memory";
    this.mem = createMemoryState();
  }

  async listAgents(filters?: {
    query?: string;
    providerId?: string;
    role?: string;
    connectionState?: string;
    authState?: string;
    sort?: "name" | "activity" | "created";
  }): Promise<AgentRecord[]> {
    let list: AgentRecord[];
    if (this.mode === "memory") {
      list = [...this.mem.agents.values()].map((a) => structuredClone(a));
    } else {
      const res = await pgQuery<Record<string, unknown>>(
        `SELECT ${AGENT_SELECT_COLS} FROM agents WHERE workspace_id = $1 ORDER BY updated_at DESC`,
        [DEFAULT_WS],
      );
      list = res.rows.map(mapPgAgent);
    }

    const q = (filters?.query ?? "").trim().toLowerCase();
    const prov = filters?.providerId && filters.providerId !== "all" ? filters.providerId : null;
    const roleFilter = filters?.role && filters.role !== "all" ? filters.role.toLowerCase() : null;
    const connFilter =
      filters?.connectionState && filters.connectionState !== "all" ? filters.connectionState : null;
    const authFilter = filters?.authState && filters.authState !== "all" ? filters.authState : null;

    list = list.filter((a) => {
      if (prov && a.providerId !== prov) return false;
      if (roleFilter && a.role.toLowerCase() !== roleFilter) return false;
      if (connFilter && a.connectionState !== connFilter) return false;
      if (authFilter && a.authState !== authFilter) return false;
      if (q) {
        const hay = `${a.id} ${a.name} ${a.providerName} ${a.platformLabel} ${a.role} ${a.description} ${a.externalAgentId ?? ""}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

    const sort = filters?.sort ?? "activity";
    list.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "created") return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      const ta = a.lastActivityAt ? Date.parse(a.lastActivityAt) : 0;
      const tb = b.lastActivityAt ? Date.parse(b.lastActivityAt) : 0;
      if (tb !== ta) return tb - ta;
      return a.name.localeCompare(b.name);
    });

    return list;
  }

  async getAgent(id: string): Promise<AgentRecord | null> {
    if (this.mode === "memory") {
      const a = this.mem.agents.get(id);
      return a ? structuredClone(a) : null;
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT ${AGENT_SELECT_COLS} FROM agents WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [DEFAULT_WS, id],
    );
    return res.rows[0] ? mapPgAgent(res.rows[0]) : null;
  }

  async getAgentByConnectionId(connectionId: string): Promise<AgentRecord | null> {
    if (this.mode === "memory") {
      for (const a of this.mem.agents.values()) {
        if (a.connectionId === connectionId) return structuredClone(a);
      }
      return null;
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT ${AGENT_SELECT_COLS} FROM agents WHERE workspace_id = $1 AND connection_id = $2 LIMIT 1`,
      [DEFAULT_WS, connectionId],
    );
    return res.rows[0] ? mapPgAgent(res.rows[0]) : null;
  }

  async getAgentByAssistantId(assistantId: string): Promise<AgentRecord | null> {
    if (this.mode === "memory") {
      for (const a of this.mem.agents.values()) {
        if (a.assistantId === assistantId) return structuredClone(a);
      }
      return null;
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT ${AGENT_SELECT_COLS} FROM agents WHERE workspace_id = $1 AND assistant_id = $2 LIMIT 1`,
      [DEFAULT_WS, assistantId],
    );
    return res.rows[0] ? mapPgAgent(res.rows[0]) : null;
  }

  async registerAgent(input: {
    name: string;
    platformId: AgentPlatformId | string;
    role?: string;
    description?: string;
    externalAgentId?: string | null;
    modelName?: string | null;
    avatarUrl?: string | null;
    permissionProfile?: PermissionProfile;
    customScopes?: string[];
    allowedProjectIds?: string[] | null;
    capabilityOverrides?: Partial<AgentCapabilities>;
    ttlDays?: number;
  }): Promise<ProvisionedAgentResult> {
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Agent name is required", 400);

    const platformId = normalizePlatformId(input.platformId);
    const descriptor = getAgentPlatform(platformId);
    const profile: PermissionProfile = input.permissionProfile ?? "collaborator";
    const scopes = stripProtectedScopes(scopesForProfile(profile, input.customScopes));
    const allowedProjectIds =
      input.allowedProjectIds === undefined ? null : input.allowedProjectIds;

    // Mint a dedicated, SHA-256-hashed delegated connection credential via the canonical ConnectionsStore
    const connStore = getConnectionsStore();
    const issued = await connStore.createConnection({
      name,
      category: "agent",
      hostId: descriptor.id,
      method: descriptor.preferredMethods[0] ?? "api",
      profile,
      customScopes: scopes,
      allowedProjectIds,
      ttlDays: input.ttlDays ?? 90,
    });

    const id = makeId("agt");
    const now = nowIso();
    const capabilityProfile: AgentCapabilities = {
      ...descriptor.defaultCapabilities,
      ...(input.capabilityOverrides ?? {}),
    };

    const record: AgentRecord = {
      id,
      workspaceId: DEFAULT_WS,
      connectionId: issued.connection.id,
      assistantId: issued.connection.assistantId,
      name,
      providerId: descriptor.providerId,
      providerName: descriptor.providerName,
      platformId: descriptor.id,
      platformLabel: descriptor.label,
      externalAgentId: input.externalAgentId?.trim() || null,
      modelName: input.modelName?.trim() || null,
      role: input.role?.trim() || "Autonomous Agent",
      description: input.description?.trim() || "",
      avatarUrl: sanitizeAvatarUrl(input.avatarUrl),
      hasCustomAvatar: false,
      permissionProfile: profile,
      scopes,
      allowedProjectIds,
      capabilityProfile,
      authState: "authorized",
      connectionState: "registered",
      currentTaskId: null,
      lastActivityAt: null,
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    if (this.mode === "memory") {
      this.mem.agents.set(id, structuredClone(record));
    } else {
      await pgQuery(
        `INSERT INTO agents (
           id, workspace_id, connection_id, assistant_id, name, provider_id, provider_name,
           platform_id, platform_label, external_agent_id, model_name, role, description,
           avatar_url, permission_profile, scopes, allowed_project_ids, capability_profile,
           auth_state, connection_state, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20,NOW(),NOW()
         )`,
        [
          record.id,
          record.workspaceId,
          record.connectionId,
          record.assistantId,
          record.name,
          record.providerId,
          record.providerName,
          record.platformId,
          record.platformLabel,
          record.externalAgentId,
          record.modelName,
          record.role,
          record.description,
          record.avatarUrl,
          record.permissionProfile,
          JSON.stringify(record.scopes),
          record.allowedProjectIds === null ? null : JSON.stringify(record.allowedProjectIds),
          JSON.stringify(record.capabilityProfile),
          record.authState,
          record.connectionState,
        ],
      );
    }

    await this.recordActivity({
      agentId: id,
      eventType: "auth",
      action: "agent.registered",
      resourceType: "agent",
      resourceId: id,
      outcome: "ok",
      detail: `Registered ${descriptor.label} identity with ${profile} profile`,
    });

    return {
      agent: record,
      connectionId: issued.connection.id,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      tokenExpiresAt: issued.expiresAt,
    };
  }

  async updateAgent(
    id: string,
    patch: {
      name?: string;
      role?: string;
      description?: string;
      externalAgentId?: string | null;
      modelName?: string | null;
      avatarUrl?: string | null;
      permissionProfile?: PermissionProfile;
      customScopes?: string[];
      allowedProjectIds?: string[] | null;
      authState?: AgentAuthState;
      connectionState?: AgentConnectionState;
      capabilityProfile?: Partial<AgentCapabilities>;
    },
  ): Promise<AgentRecord> {
    const existing = await this.getAgent(id);
    if (!existing) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    if (existing.authState === "revoked" && patch.authState === "authorized") {
      throw new WorkspaceError("CONFLICT", "Revoked agents cannot be re-authorized; register a new credential grant.", 409);
    }

    const nextProfile = patch.permissionProfile ?? existing.permissionProfile;
    const nextScopes =
      patch.permissionProfile !== undefined || patch.customScopes !== undefined
        ? stripProtectedScopes(scopesForProfile(nextProfile, patch.customScopes ?? existing.scopes))
        : existing.scopes;
    const nextProjects =
      patch.allowedProjectIds !== undefined ? patch.allowedProjectIds : existing.allowedProjectIds;
    const nextAuthState = patch.authState ?? existing.authState;
    const nextConnState =
      patch.connectionState ??
      (nextAuthState === "suspended"
        ? "suspended"
        : nextAuthState === "authorized" && existing.connectionState === "suspended"
          ? "idle"
          : existing.connectionState);
    const nextCaps = patch.capabilityProfile
      ? { ...existing.capabilityProfile, ...patch.capabilityProfile }
      : existing.capabilityProfile;

    const updated: AgentRecord = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
      role: patch.role !== undefined ? patch.role.trim() || existing.role : existing.role,
      description: patch.description !== undefined ? patch.description.trim() : existing.description,
      externalAgentId:
        patch.externalAgentId !== undefined
          ? patch.externalAgentId?.trim() || null
          : existing.externalAgentId,
      modelName:
        patch.modelName !== undefined ? patch.modelName?.trim() || null : existing.modelName,
      avatarUrl:
        patch.avatarUrl !== undefined ? sanitizeAvatarUrl(patch.avatarUrl) : existing.avatarUrl,
      permissionProfile: nextProfile,
      scopes: nextScopes,
      allowedProjectIds: nextProjects,
      capabilityProfile: nextCaps,
      authState: nextAuthState,
      connectionState: nextConnState,
      updatedAt: nowIso(),
    };

    if (this.mode === "memory") {
      this.mem.agents.set(id, structuredClone(updated));
    } else {
      await pgQuery(
        `UPDATE agents
         SET name = $3, role = $4, description = $5, external_agent_id = $6, model_name = $7,
             avatar_url = $8, permission_profile = $9, scopes = $10::jsonb,
             allowed_project_ids = $11::jsonb, capability_profile = $12::jsonb,
             auth_state = $13, connection_state = $14, updated_at = NOW()
         WHERE workspace_id = $1 AND id = $2`,
        [
          DEFAULT_WS,
          id,
          updated.name,
          updated.role,
          updated.description,
          updated.externalAgentId,
          updated.modelName,
          updated.avatarUrl,
          updated.permissionProfile,
          JSON.stringify(updated.scopes),
          updated.allowedProjectIds === null ? null : JSON.stringify(updated.allowedProjectIds),
          JSON.stringify(updated.capabilityProfile),
          updated.authState,
          updated.connectionState,
        ],
      );
    }

    // Keep linked delegated connection strictly synchronized with agent permissions & suspension
    if (existing.connectionId) {
      await getConnectionsStore()
        .updateConnection(existing.connectionId, {
          name: updated.name,
          profile: updated.permissionProfile,
          customScopes: updated.scopes,
          allowedProjectIds: updated.allowedProjectIds,
          enabled: updated.authState === "authorized",
        })
        .catch(() => null);
    }

    if (updated.authState === "suspended") {
      await this.revokeAllBrowserSessions(id);
    }

    await this.recordActivity({
      agentId: id,
      eventType: "config",
      action:
        patch.authState === "suspended"
          ? "agent.suspended"
          : patch.authState === "authorized" && existing.authState === "suspended"
            ? "agent.resumed"
            : "agent.updated",
      resourceType: "agent",
      resourceId: id,
      outcome: "ok",
      detail: `Updated profile/permissions (${updated.permissionProfile}, ${updated.authState})`,
    });

    return updated;
  }

  async rotateAgentCredentials(id: string): Promise<ProvisionedAgentResult> {
    const agent = await this.getAgent(id);
    if (!agent) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    if (agent.authState === "revoked") {
      throw new WorkspaceError("CONFLICT", "Cannot rotate credentials for a revoked agent", 409);
    }
    if (!agent.connectionId) {
      throw new WorkspaceError("CONFLICT", "Agent has no linked connection credential", 409);
    }
    const issued = await getConnectionsStore().rotateConnectionToken(agent.connectionId);
    await this.revokeAllBrowserSessions(id);
    await this.recordActivity({
      agentId: id,
      eventType: "auth",
      action: "agent.credentials_rotated",
      resourceType: "agent",
      resourceId: id,
      outcome: "ok",
      detail: "Rotated Bearer & refresh tokens and revoked prior browser sessions",
    });
    return {
      agent,
      connectionId: issued.connection.id,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      tokenExpiresAt: issued.expiresAt,
    };
  }

  async revokeAgent(id: string): Promise<AgentRecord> {
    const existing = await this.getAgent(id);
    if (!existing) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    const now = nowIso();
    const updated: AgentRecord = {
      ...existing,
      authState: "revoked",
      connectionState: "revoked",
      revokedAt: now,
      updatedAt: now,
    };
    if (this.mode === "memory") {
      this.mem.agents.set(id, structuredClone(updated));
    } else {
      await pgQuery(
        `UPDATE agents
         SET auth_state = 'revoked', connection_state = 'revoked', revoked_at = NOW(), updated_at = NOW()
         WHERE workspace_id = $1 AND id = $2`,
        [DEFAULT_WS, id],
      );
    }
    if (existing.connectionId) {
      await getConnectionsStore().revokeConnection(existing.connectionId).catch(() => null);
    }
    await this.revokeAllBrowserSessions(id);
    await this.recordActivity({
      agentId: id,
      eventType: "auth",
      action: "agent.revoked",
      resourceType: "agent",
      resourceId: id,
      outcome: "ok",
      detail: "Revoked agent identity, API tokens, and active browser sessions",
    });
    return updated;
  }

  async deleteAgent(id: string): Promise<void> {
    const existing = await this.getAgent(id);
    if (!existing) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    if (existing.connectionId) {
      await getConnectionsStore().removeConnection(existing.connectionId).catch(() => null);
    }
    if (this.mode === "memory") {
      this.mem.agents.delete(id);
      this.mem.avatars.delete(id);
      return;
    }
    await pgQuery(`DELETE FROM agents WHERE workspace_id = $1 AND id = $2`, [DEFAULT_WS, id]);
  }

  // ── Custom Avatar Storage ─────────────────────────────────────────────────
  async setAgentAvatar(id: string, bytes: Buffer, mime: string): Promise<AgentRecord> {
    const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
    if (!allowed.has(mime)) {
      throw new WorkspaceError("VALIDATION", "Avatar must be PNG, JPEG, WebP, or SVG", 400);
    }
    if (bytes.length > 512 * 1024) {
      throw new WorkspaceError("VALIDATION", "Avatar image must be 512 KB or smaller", 400);
    }
    const agent = await this.getAgent(id);
    if (!agent) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${id}`, 404);
    const avatarUrl = `/api/agents/${encodeURIComponent(id)}/avatar?v=${Date.now()}`;
    if (this.mode === "memory") {
      this.mem.avatars.set(id, { bytes, mime });
      agent.avatarUrl = avatarUrl;
      agent.hasCustomAvatar = true;
      agent.updatedAt = nowIso();
      this.mem.agents.set(id, agent);
      return structuredClone(agent);
    }
    await pgQuery(
      `UPDATE agents SET avatar_data = $3, avatar_mime = $4, avatar_url = $5, updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2`,
      [DEFAULT_WS, id, bytes, mime, avatarUrl],
    );
    return (await this.getAgent(id))!;
  }

  async getAgentAvatar(id: string): Promise<{ bytes: Buffer; mime: string } | null> {
    if (this.mode === "memory") {
      return this.mem.avatars.get(id) ?? null;
    }
    const res = await pgQuery<{ avatar_data: Buffer | null; avatar_mime: string | null }>(
      `SELECT avatar_data, avatar_mime FROM agents WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [DEFAULT_WS, id],
    );
    const row = res.rows[0];
    if (!row?.avatar_data || !row.avatar_mime) return null;
    return { bytes: row.avatar_data, mime: row.avatar_mime };
  }

  // ── Short-Lived Isolated Agent Browser Sessions ───────────────────────────
  async createBrowserSession(input: {
    agentId: string;
    connectionId: string | null;
    scopes: string[];
    sessionToken: string;
    expiresAt: string;
  }): Promise<AgentBrowserSessionRecord> {
    const id = makeId("abs");
    const tokenHash = sha256Hex(input.sessionToken);
    const now = nowIso();
    const record: AgentBrowserSessionRecord = {
      id,
      workspaceId: DEFAULT_WS,
      agentId: input.agentId,
      connectionId: input.connectionId,
      scopes: stripProtectedScopes(input.scopes),
      expiresAt: input.expiresAt,
      revokedAt: null,
      lastSeenAt: now,
      createdAt: now,
    };

    if (this.mode === "memory") {
      this.mem.browserSessions.set(tokenHash, { ...record, tokenHash });
    } else {
      await pgQuery(
        `INSERT INTO agent_browser_sessions (
           id, workspace_id, agent_id, connection_id, session_token_hash, scopes, expires_at, last_seen_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,NOW(),NOW())`,
        [
          record.id,
          record.workspaceId,
          record.agentId,
          record.connectionId,
          tokenHash,
          JSON.stringify(record.scopes),
          record.expiresAt,
        ],
      );
    }

    await this.recordActivity({
      agentId: input.agentId,
      eventType: "session",
      action: "agent.browser_session_created",
      resourceType: "browser_session",
      resourceId: id,
      outcome: "ok",
      detail: `Short-lived isolated browser session issued (expires ${input.expiresAt})`,
    });

    return record;
  }

  async verifyBrowserSession(rawSessionToken: string): Promise<{
    session: AgentBrowserSessionRecord;
    agent: AgentRecord;
  } | null> {
    const tokenHash = sha256Hex(rawSessionToken);
    if (this.mode === "memory") {
      const s = this.mem.browserSessions.get(tokenHash);
      if (!s || s.revokedAt || Date.parse(s.expiresAt) <= Date.now()) return null;
      const agent = this.mem.agents.get(s.agentId);
      if (!agent || agent.authState !== "authorized") return null;
      s.lastSeenAt = nowIso();
      const { tokenHash: _th, ...rest } = s;
      return { session: structuredClone(rest), agent: structuredClone(agent) };
    }

    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM agent_browser_sessions
       WHERE workspace_id = $1 AND session_token_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()
       LIMIT 1`,
      [DEFAULT_WS, tokenHash],
    );
    const row = res.rows[0];
    if (!row) return null;
    const session = mapPgBrowserSession(row);
    const agent = await this.getAgent(session.agentId);
    if (!agent || agent.authState !== "authorized") return null;
    if (agent.connectionId) {
      const conn = await getConnectionsStore().getConnection(agent.connectionId).catch(() => null);
      if (!conn || !conn.enabled || conn.revokedAt) return null;
    }
    void pgQuery(`UPDATE agent_browser_sessions SET last_seen_at = NOW() WHERE id = $1`, [session.id]).catch(() => {});
    return { session, agent };
  }

  async listBrowserSessions(agentId: string): Promise<AgentBrowserSessionRecord[]> {
    if (this.mode === "memory") {
      return [...this.mem.browserSessions.values()]
        .filter((s) => s.agentId === agentId)
        .map(({ tokenHash: _th, ...rest }) => structuredClone(rest));
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM agent_browser_sessions WHERE workspace_id = $1 AND agent_id = $2 ORDER BY created_at DESC LIMIT 30`,
      [DEFAULT_WS, agentId],
    );
    return res.rows.map(mapPgBrowserSession);
  }

  async revokeBrowserSession(sessionId: string): Promise<void> {
    if (this.mode === "memory") {
      for (const s of this.mem.browserSessions.values()) {
        if (s.id === sessionId) s.revokedAt = nowIso();
      }
      return;
    }
    await pgQuery(
      `UPDATE agent_browser_sessions SET revoked_at = NOW() WHERE workspace_id = $1 AND id = $2`,
      [DEFAULT_WS, sessionId],
    );
  }

  async revokeAllBrowserSessions(agentId: string): Promise<void> {
    if (this.mode === "memory") {
      const now = nowIso();
      for (const s of this.mem.browserSessions.values()) {
        if (s.agentId === agentId && !s.revokedAt) s.revokedAt = now;
      }
      return;
    }
    await pgQuery(
      `UPDATE agent_browser_sessions SET revoked_at = NOW() WHERE workspace_id = $1 AND agent_id = $2 AND revoked_at IS NULL`,
      [DEFAULT_WS, agentId],
    );
  }

  /** First authenticated identity retrieval confirms contact, not a running task or execution. */
  async recordIdentityContact(agentId: string): Promise<void> {
    if (this.mode === "memory") {
      const current = this.mem.agents.get(agentId);
      if (current?.authState === "authorized" && current.connectionState === "registered") {
        current.connectionState = "idle";
        current.lastActivityAt = nowIso();
        current.updatedAt = current.lastActivityAt;
      }
      return;
    }
    await pgQuery(
      `UPDATE agents SET connection_state='idle', last_activity_at=NOW(), updated_at=NOW()
       WHERE workspace_id=$1 AND id=$2 AND auth_state='authorized' AND connection_state='registered'`,
      [DEFAULT_WS, agentId],
    );
  }

  // ── Heartbeat & Execution Instances ───────────────────────────────────────
  async recordHeartbeat(
    agentId: string,
    input: {
      taskId?: string | null;
      projectId?: string | null;
      status?: AgentExecutionInstance["status"];
      connectionState?: AgentConnectionState;
      summary?: string;
      modelName?: string;
      checkpointId?: string | null;
      executionId?: string | null;
    },
  ): Promise<{ agent: AgentRecord; execution: AgentExecutionInstance }> {
    const agent = await this.getAgent(agentId);
    if (!agent) throw new WorkspaceError("NOT_FOUND", `Agent not found: ${agentId}`, 404);
    const now = nowIso();
    const execId = input.executionId?.trim() || makeId("exe");
    const status = input.status ?? (input.taskId ? "running" : "waiting");
    const nextConnState: AgentConnectionState =
      agent.authState !== "authorized"
        ? agent.connectionState
        : input.connectionState ?? (status === "running" ? "connected" : "idle");

    const execution: AgentExecutionInstance = {
      id: execId,
      workspaceId: DEFAULT_WS,
      agentId,
      taskId: input.taskId ?? null,
      projectId: input.projectId ?? null,
      status,
      summary: redactSecrets(input.summary ?? ""),
      checkpointId: input.checkpointId ?? null,
      startedAt: now,
      endedAt: status === "completed" || status === "failed" ? now : null,
      lastHeartbeatAt: now,
    };

    if (this.mode === "memory") {
      const prevExec = this.mem.executions.get(execId);
      if (prevExec) execution.startedAt = prevExec.startedAt;
      this.mem.executions.set(execId, execution);
      agent.lastActivityAt = now;
      agent.currentTaskId = status === "completed" || status === "failed" ? null : (input.taskId ?? agent.currentTaskId);
      agent.connectionState = nextConnState;
      if (input.modelName?.trim()) agent.modelName = input.modelName.trim();
      agent.updatedAt = now;
      this.mem.agents.set(agentId, agent);
    } else {
      await pgQuery(
        `INSERT INTO agent_execution_instances (
           id, workspace_id, agent_id, task_id, project_id, status, summary, checkpoint_id, started_at, ended_at, last_heartbeat_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),$9,NOW())
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           summary = CASE WHEN EXCLUDED.summary <> '' THEN EXCLUDED.summary ELSE agent_execution_instances.summary END,
           checkpoint_id = COALESCE(EXCLUDED.checkpoint_id, agent_execution_instances.checkpoint_id),
           ended_at = EXCLUDED.ended_at,
           last_heartbeat_at = NOW()`,
        [
          execution.id,
          DEFAULT_WS,
          agentId,
          execution.taskId,
          execution.projectId,
          execution.status,
          execution.summary,
          execution.checkpointId,
          execution.endedAt,
        ],
      );
      await pgQuery(
        `UPDATE agents
         SET last_activity_at = NOW(),
             current_task_id = CASE WHEN $3 IN ('completed','failed') THEN NULL ELSE COALESCE($4, current_task_id) END,
             connection_state = $5,
             model_name = COALESCE($6, model_name),
             updated_at = NOW()
         WHERE workspace_id = $1 AND id = $2`,
        [DEFAULT_WS, agentId, status, input.taskId ?? null, nextConnState, input.modelName?.trim() || null],
      );
    }

    await this.recordActivity({
      agentId,
      executionId: execId,
      eventType: "heartbeat",
      action: `execution.${status}`,
      resourceType: input.taskId ? "task" : "agent",
      resourceId: input.taskId ?? agentId,
      projectId: input.projectId ?? null,
      outcome: status === "failed" ? "error" : "ok",
      detail: execution.summary || `Heartbeat (${status})`,
    });

    const refreshed = (await this.getAgent(agentId))!;
    return { agent: refreshed, execution };
  }

  async listExecutionInstances(agentId: string): Promise<AgentExecutionInstance[]> {
    if (this.mode === "memory") {
      return [...this.mem.executions.values()]
        .filter((e) => e.agentId === agentId)
        .sort((a, b) => Date.parse(b.lastHeartbeatAt) - Date.parse(a.lastHeartbeatAt));
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM agent_execution_instances WHERE workspace_id = $1 AND agent_id = $2 ORDER BY last_heartbeat_at DESC LIMIT 50`,
      [DEFAULT_WS, agentId],
    );
    return res.rows.map(mapPgExecution);
  }

  // ── Private Agent Working Memory (Distinct from Shared Intelligence) ──────
  async listPrivateMemories(agentId: string): Promise<AgentPrivateMemory[]> {
    if (this.mode === "memory") {
      return [...this.mem.memories.values()]
        .filter((m) => m.agentId === agentId)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM agent_memories WHERE workspace_id = $1 AND agent_id = $2 ORDER BY updated_at DESC LIMIT 200`,
      [DEFAULT_WS, agentId],
    );
    return res.rows.map(mapPgMemory);
  }

  async createPrivateMemory(
    agentId: string,
    input: {
      title: string;
      content: string;
      projectId?: string | null;
      category?: string;
      tags?: string[];
    },
  ): Promise<AgentPrivateMemory> {
    const title = input.title.trim();
    const content = input.content.trim();
    if (!title || !content) {
      throw new WorkspaceError("VALIDATION", "title and content are required", 400);
    }
    const id = makeId("agm");
    const now = nowIso();
    const rec: AgentPrivateMemory = {
      id,
      workspaceId: DEFAULT_WS,
      agentId,
      projectId: input.projectId ?? null,
      title,
      content: redactSecrets(content),
      category: input.category?.trim() || "working_note",
      tags: Array.isArray(input.tags) ? input.tags.map(String) : [],
      promotedIntelligenceId: null,
      createdAt: now,
      updatedAt: now,
    };
    if (this.mode === "memory") {
      this.mem.memories.set(id, rec);
    } else {
      await pgQuery(
        `INSERT INTO agent_memories (id, workspace_id, agent_id, project_id, title, content, category, tags, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW(),NOW())`,
        [rec.id, DEFAULT_WS, rec.agentId, rec.projectId, rec.title, rec.content, rec.category, JSON.stringify(rec.tags)],
      );
    }
    await this.recordActivity({
      agentId,
      eventType: "memory",
      action: "agent.memory.write",
      resourceType: "agent_memory",
      resourceId: id,
      projectId: rec.projectId,
      outcome: "ok",
      detail: `Saved private working note: ${rec.title}`,
    });
    return rec;
  }

  async markMemoryPromoted(memoryId: string, intelligenceId: string): Promise<void> {
    if (this.mode === "memory") {
      const m = this.mem.memories.get(memoryId);
      if (m) {
        m.promotedIntelligenceId = intelligenceId;
        m.updatedAt = nowIso();
      }
      return;
    }
    await pgQuery(
      `UPDATE agent_memories SET promoted_intelligence_id = $2, updated_at = NOW() WHERE id = $1`,
      [memoryId, intelligenceId],
    );
  }

  async deletePrivateMemory(agentId: string, memoryId: string): Promise<void> {
    if (this.mode === "memory") {
      const m = this.mem.memories.get(memoryId);
      if (m && m.agentId === agentId) this.mem.memories.delete(memoryId);
      return;
    }
    await pgQuery(`DELETE FROM agent_memories WHERE workspace_id = $1 AND agent_id = $2 AND id = $3`, [
      DEFAULT_WS,
      agentId,
      memoryId,
    ]);
  }

  // ── Real Recorded Activity ────────────────────────────────────────────────
  async recordActivity(input: {
    agentId: string;
    executionId?: string | null;
    eventType: string;
    action: string;
    resourceType?: string | null;
    resourceId?: string | null;
    projectId?: string | null;
    outcome?: AgentActivityEvent["outcome"];
    detail: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentActivityEvent> {
    const rec: AgentActivityEvent = {
      id: makeId("act"),
      workspaceId: DEFAULT_WS,
      agentId: input.agentId,
      executionId: input.executionId ?? null,
      eventType: input.eventType,
      action: input.action,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      projectId: input.projectId ?? null,
      outcome: input.outcome ?? "ok",
      detail: redactSecrets(input.detail).slice(0, 600),
      metadata: input.metadata ?? {},
      createdAt: nowIso(),
    };
    if (this.mode === "memory") {
      this.mem.activity.unshift(rec);
      if (this.mem.activity.length > 500) this.mem.activity.length = 500;
      return rec;
    }
    await pgQuery(
      `INSERT INTO agent_activity_log (
         id, workspace_id, agent_id, execution_id, event_type, action, resource_type, resource_id, project_id, outcome, detail, metadata, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,NOW())`,
      [
        rec.id,
        DEFAULT_WS,
        rec.agentId,
        rec.executionId,
        rec.eventType,
        rec.action,
        rec.resourceType,
        rec.resourceId,
        rec.projectId,
        rec.outcome,
        rec.detail,
        JSON.stringify(rec.metadata),
      ],
    ).catch(() => {});
    return rec;
  }

  async listActivity(agentId?: string, limit = 80): Promise<AgentActivityEvent[]> {
    const capped = Math.min(200, Math.max(1, limit));
    if (this.mode === "memory") {
      return this.mem.activity
        .filter((e) => !agentId || e.agentId === agentId)
        .slice(0, capped);
    }
    const res = agentId
      ? await pgQuery<Record<string, unknown>>(
          `SELECT * FROM agent_activity_log WHERE workspace_id = $1 AND agent_id = $2 ORDER BY created_at DESC LIMIT $3`,
          [DEFAULT_WS, agentId, capped],
        )
      : await pgQuery<Record<string, unknown>>(
          `SELECT * FROM agent_activity_log WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
          [DEFAULT_WS, capped],
        );
    return res.rows.map(mapPgActivity);
  }

  // ── Cross-Agent Communication & Delegation ────────────────────────────────
  async listMessages(opts?: { agentId?: string; projectId?: string; limit?: number }): Promise<AgentMessageRecord[]> {
    const limit = Math.min(200, Math.max(1, opts?.limit ?? 80));
    if (this.mode === "memory") {
      return [...this.mem.messages.values()]
        .filter((m) => {
          if (opts?.agentId && m.fromAgentId !== opts.agentId && m.toAgentId !== opts.agentId) return false;
          if (opts?.projectId && m.projectId !== opts.projectId) return false;
          return true;
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, limit);
    }
    const where = [`workspace_id = $1`];
    const params: unknown[] = [DEFAULT_WS];
    let p = 2;
    if (opts?.agentId) {
      where.push(`(from_agent_id = $${p} OR to_agent_id = $${p})`);
      params.push(opts.agentId);
      p++;
    }
    if (opts?.projectId) {
      where.push(`project_id = $${p}`);
      params.push(opts.projectId);
      p++;
    }
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM agent_messages WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT $${p}`,
      [...params, limit],
    );
    return res.rows.map(mapPgMessage);
  }

  async sendMessage(input: {
    fromAgentId: string | null;
    fromName: string;
    toAgentId?: string | null;
    projectId?: string | null;
    taskId?: string | null;
    handoffId?: string | null;
    kind?: AgentMessageKind;
    subject?: string;
    body: string;
    payload?: Record<string, unknown>;
  }): Promise<AgentMessageRecord> {
    const body = input.body.trim();
    if (!body) throw new WorkspaceError("VALIDATION", "Message body is required", 400);
    const id = makeId("amsg");
    const now = nowIso();
    const rec: AgentMessageRecord = {
      id,
      workspaceId: DEFAULT_WS,
      fromAgentId: input.fromAgentId,
      fromName: input.fromName,
      toAgentId: input.toAgentId ?? null,
      projectId: input.projectId ?? null,
      taskId: input.taskId ?? null,
      handoffId: input.handoffId ?? null,
      kind: input.kind ?? "message",
      subject: input.subject?.trim() || "",
      body: redactSecrets(body),
      status: "open",
      payload: input.payload ?? {},
      createdAt: now,
      updatedAt: now,
    };
    if (this.mode === "memory") {
      this.mem.messages.set(id, rec);
    } else {
      await pgQuery(
        `INSERT INTO agent_messages (
           id, workspace_id, from_agent_id, from_name, to_agent_id, project_id, task_id,
           handoff_id, kind, subject, body, status, payload, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,NOW(),NOW())`,
        [
          rec.id,
          DEFAULT_WS,
          rec.fromAgentId,
          rec.fromName,
          rec.toAgentId,
          rec.projectId,
          rec.taskId,
          rec.handoffId,
          rec.kind,
          rec.subject,
          rec.body,
          rec.status,
          JSON.stringify(rec.payload),
        ],
      );
    }

    if (rec.fromAgentId) {
      await this.recordActivity({
        agentId: rec.fromAgentId,
        eventType: "communication",
        action: `agent.message.${rec.kind}`,
        resourceType: "agent_message",
        resourceId: id,
        projectId: rec.projectId,
        outcome: "ok",
        detail: rec.subject || rec.body.slice(0, 140),
      });
    }
    return rec;
  }

  async updateMessageStatus(
    id: string,
    status: AgentMessageRecord["status"],
  ): Promise<void> {
    if (this.mode === "memory") {
      const m = this.mem.messages.get(id);
      if (m) {
        m.status = status;
        m.updatedAt = nowIso();
      }
      return;
    }
    await pgQuery(
      `UPDATE agent_messages SET status = $2, updated_at = NOW() WHERE workspace_id = $1 AND id = $3`,
      [DEFAULT_WS, status, id],
    );
  }

  // ── External Agent Authorization Requests ─────────────────────────────────
  async createAccessRequest(input: {
    requestedName: string;
    platformId: string;
    externalAgentId?: string | null;
    role?: string;
    description?: string;
    requestedProfile?: PermissionProfile;
    requestedScopes?: string[];
    requestedProjectIds?: string[] | null;
    callbackInfo?: string | null;
  }): Promise<AgentAccessRequest> {
    const requestedName = input.requestedName.trim().slice(0, 120);
    if (!requestedName) {
      throw new WorkspaceError("VALIDATION", "requestedName is required", 400);
    }
    const platformId = normalizePlatformId(input.platformId);
    const descriptor = getAgentPlatform(platformId);
    const id = makeId("areq");
    const now = nowIso();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const req: AgentAccessRequest = {
      id,
      workspaceId: DEFAULT_WS,
      requestedName,
      providerId: descriptor.providerId,
      platformId,
      externalAgentId: input.externalAgentId?.trim().slice(0, 120) || null,
      role: input.role?.trim().slice(0, 80) || "Autonomous Agent",
      description: input.description?.trim().slice(0, 600) || "",
      requestedProfile: input.requestedProfile ?? "collaborator",
      requestedScopes: stripProtectedScopes(input.requestedScopes ?? []),
      requestedProjectIds: input.requestedProjectIds ?? null,
      callbackInfo: input.callbackInfo?.trim().slice(0, 240) || null,
      status: "pending",
      approvedAgentId: null,
      decidedAt: null,
      expiresAt,
      createdAt: now,
    };
    if (this.mode === "memory") {
      this.mem.requests.set(id, req);
    } else {
      await pgQuery(
        `INSERT INTO agent_access_requests (
           id, workspace_id, requested_name, provider_id, platform_id, external_agent_id,
           role, description, requested_profile, requested_scopes, requested_project_ids,
           callback_info, status, expires_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,'pending',$13,NOW())`,
        [
          req.id,
          DEFAULT_WS,
          req.requestedName,
          req.providerId,
          req.platformId,
          req.externalAgentId,
          req.role,
          req.description,
          req.requestedProfile,
          JSON.stringify(req.requestedScopes),
          req.requestedProjectIds ? JSON.stringify(req.requestedProjectIds) : null,
          req.callbackInfo,
          req.expiresAt,
        ],
      );
    }
    return req;
  }

  async listAccessRequests(status?: AgentAccessRequest["status"]): Promise<AgentAccessRequest[]> {
    if (this.mode === "memory") {
      return [...this.mem.requests.values()]
        .filter((r) => !status || r.status === status)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }
    const res = status
      ? await pgQuery<Record<string, unknown>>(
          `SELECT * FROM agent_access_requests WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT 50`,
          [DEFAULT_WS, status],
        )
      : await pgQuery<Record<string, unknown>>(
          `SELECT * FROM agent_access_requests WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50`,
          [DEFAULT_WS],
        );
    return res.rows.map(mapPgRequest);
  }

  async approveAccessRequest(
    requestId: string,
    overrides?: {
      permissionProfile?: PermissionProfile;
      allowedProjectIds?: string[] | null;
      customScopes?: string[];
    },
  ): Promise<ProvisionedAgentResult> {
    let target: AgentAccessRequest | null = null;
    if (this.mode === "memory") {
      target = this.mem.requests.get(requestId) ?? null;
    } else {
      const res = await pgQuery<Record<string, unknown>>(
        `SELECT * FROM agent_access_requests WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
        [DEFAULT_WS, requestId],
      );
      target = res.rows[0] ? mapPgRequest(res.rows[0]) : null;
    }
    if (!target) throw new WorkspaceError("NOT_FOUND", `Access request not found: ${requestId}`, 404);
    if (target.status !== "pending") {
      throw new WorkspaceError("CONFLICT", `Access request is already ${target.status}`, 409);
    }
    if (Date.parse(target.expiresAt) <= Date.now()) {
      throw new WorkspaceError("CONFLICT", "Access request has expired", 409);
    }

    const provisioned = await this.registerAgent({
      name: target.requestedName,
      platformId: target.platformId,
      role: target.role,
      description: target.description,
      externalAgentId: target.externalAgentId,
      permissionProfile: overrides?.permissionProfile ?? target.requestedProfile,
      customScopes: overrides?.customScopes ?? (target.requestedScopes.length ? target.requestedScopes : undefined),
      allowedProjectIds:
        overrides?.allowedProjectIds !== undefined
          ? overrides.allowedProjectIds
          : target.requestedProjectIds,
    });

    if (this.mode === "memory") {
      target.status = "approved";
      target.approvedAgentId = provisioned.agent.id;
      target.decidedAt = nowIso();
    } else {
      await pgQuery(
        `UPDATE agent_access_requests
         SET status = 'approved', approved_agent_id = $2, decided_at = NOW()
         WHERE id = $1`,
        [requestId, provisioned.agent.id],
      );
    }
    return provisioned;
  }

  async rejectAccessRequest(requestId: string): Promise<void> {
    if (this.mode === "memory") {
      const r = this.mem.requests.get(requestId);
      if (r && r.status === "pending") {
        r.status = "rejected";
        r.decidedAt = nowIso();
      }
      return;
    }
    await pgQuery(
      `UPDATE agent_access_requests SET status = 'rejected', decided_at = NOW() WHERE workspace_id = $1 AND id = $2 AND status = 'pending'`,
      [DEFAULT_WS, requestId],
    );
  }
}

const g = globalThis as typeof globalThis & { __unriftAgentsStore?: AgentsStore };

export function getAgentsStore(): AgentsStore {
  if (!g.__unriftAgentsStore) {
    g.__unriftAgentsStore = new AgentsStore();
  }
  return g.__unriftAgentsStore;
}
