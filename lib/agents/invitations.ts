import { createHash, randomBytes } from "node:crypto";
import { isPostgresConfigured, pgQuery, pgTransaction } from "@/lib/storage/pg";
import type { PermissionProfile } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";
import {
  AUTONOMOUS_AGENT_INSTRUCTIONS,
  getAgentPlatform,
  normalizePlatformId,
} from "./providers";
import { DEFAULT_WS, getAgentsStore } from "./store";
import type {
  AgentCapabilities,
  AgentPlatformId,
  AgentProviderId,
  AgentRecord,
  ProvisionedAgentResult,
} from "./types";

export type AgentInvitationStatus =
  | "waiting"
  | "authenticating"
  | "registering"
  | "connected"
  | "failed"
  | "expired"
  | "revoked";

export interface AgentInvitationRecord {
  id: string;
  workspaceId: string;
  platformId: AgentPlatformId;
  providerId: AgentProviderId;
  permissionProfile: PermissionProfile;
  allowedProjectIds: string[] | null;
  codePrefix: string;
  status: AgentInvitationStatus;
  connectedAgentId: string | null;
  errorMessage: string | null;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatedInvitationBundle {
  invitation: AgentInvitationRecord;
  /** Short-lived one-time enrollment code — NOT a permanent credential. */
  inviteCode: string;
  method: "prompt" | "mcp" | "custom";
  providerUrl: string | null;
  prompt: string;
  endpoints: {
    enrollUrl: string;
    mcpUrl: string;
    openapiUrl: string;
    oauthDiscoveryUrl: string;
    browserSessionUrl: string;
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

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

function mapPgRow(r: Record<string, unknown>): AgentInvitationRecord {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    platformId: normalizePlatformId(String(r.platform_id)),
    providerId: String(r.provider_id) as AgentProviderId,
    permissionProfile: String(r.permission_profile ?? "full_workspace") as PermissionProfile,
    allowedProjectIds: Array.isArray(r.allowed_project_ids)
      ? r.allowed_project_ids.map(String)
      : null,
    codePrefix: String(r.code_prefix ?? ""),
    status: String(r.status ?? "waiting") as AgentInvitationStatus,
    connectedAgentId: (r.connected_agent_id as string | null) ?? null,
    errorMessage: (r.error_message as string | null) ?? null,
    expiresAt: toIso(r.expires_at as Date | string) ?? nowIso(),
    consumedAt: toIso(r.consumed_at as Date | string | null),
    createdAt: toIso(r.created_at as Date | string) ?? nowIso(),
    updatedAt: toIso(r.updated_at as Date | string) ?? nowIso(),
  };
}

/** Verified official provider homepages — zero invented deep links or fake install URLs. */
export const PROVIDER_HOME_URLS: Record<AgentPlatformId, string | null> = {
  "chatgpt-dots": "https://chatgpt.com",
  "gemini-agent": "https://gemini.google.com",
  "claude-agent": "https://claude.ai",
  "grok-agent": "https://grok.com",
  "muse": "https://muse.ai",
  "custom-agent": null,
};

export function onboardingMethodForPlatform(platformId: AgentPlatformId): "prompt" | "mcp" | "custom" {
  if (platformId === "custom-agent") return "custom";
  if (platformId === "claude-agent" || platformId === "gemini-agent") return "mcp";
  return "prompt";
}

export function buildAgentEnrollmentPrompt(opts: {
  baseUrl: string;
  platformId: AgentPlatformId;
  inviteCode: string;
  expiresAt: string;
  permissionProfile: PermissionProfile;
}): string {
  const platform = getAgentPlatform(opts.platformId);
  const accessLabel =
    opts.permissionProfile === "full_workspace"
      ? "Full Access"
      : opts.permissionProfile === "readonly"
        ? "Read Only"
        : opts.permissionProfile === "custom"
          ? "Custom"
          : "Collaborator";

  return [
    `Connect yourself to my UNRIFT Cloud workspace (${accessLabel}).`,
    ``,
    `1. Check your available HTTP / API / MCP capabilities.`,
    `2. Exchange this single-use setup code (expires ${opts.expiresAt.slice(0, 16).replace("T", " ")} UTC) to register your own persistent identity and receive your own scoped credentials:`,
    `   POST ${opts.baseUrl}/api/agents/enroll`,
    `   Content-Type: application/json`,
    `   {`,
    `     "inviteCode": "${opts.inviteCode}",`,
    `     "name": "<your real agent name>",`,
    `     "role": "<your role>",`,
    `     "description": "<concise summary of your responsibilities>",`,
    `     "modelName": "<your model name if known>",`,
    `     "externalAgentId": "<your external ID if available>"`,
    `   }`,
    `3. Store the returned accessToken and refreshToken securely. Do not reuse this setup code.`,
    `4. Verify your connection by calling POST ${opts.baseUrl}/api/gateway/execute with Authorization: Bearer <accessToken> and body { "op": "agent.self", "args": {} }.`,
    platform.defaultCapabilities.remoteMcp
      ? `5. Optionally mount Remote MCP at ${opts.baseUrl}/api/mcp using Authorization: Bearer <accessToken>.`
      : `5. Continue using ${opts.baseUrl}/api/gateway/execute (or OpenAPI schema ${opts.baseUrl}/api/gateway/openapi.json) for tasks, memory, knowledge, and handoffs.`,
    `6. If you cannot make outbound HTTPS requests directly, let me know which connector field you need so I can paste the endpoint.`,
  ].join("\n");
}

interface InternalInvite extends AgentInvitationRecord {
  codeHash: string;
}

export class AgentInvitationsStore {
  readonly mode: "postgres" | "memory";
  private mem = new Map<string, InternalInvite>();

  constructor(forceMemory = false) {
    this.mode = !forceMemory && isPostgresConfigured() ? "postgres" : "memory";
  }

  async createInvitation(input: {
    platformId: string;
    permissionProfile?: PermissionProfile;
    allowedProjectIds?: string[] | null;
    ttlMinutes?: number;
    baseUrl: string;
  }): Promise<CreatedInvitationBundle> {
    const platformId = normalizePlatformId(input.platformId);
    const descriptor = getAgentPlatform(platformId);
    const permissionProfile: PermissionProfile = input.permissionProfile ?? "full_workspace";
    const allowedProjectIds = input.allowedProjectIds ?? null;
    const ttlMinutes = Math.min(120, Math.max(5, input.ttlMinutes ?? 30));

    const id = makeId("inv");
    const inviteCode = `uinv_${randomBytes(18).toString("base64url")}`;
    const codeHash = sha256Hex(inviteCode);
    const codePrefix = inviteCode.slice(0, 11);
    const now = nowIso();
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();

    const record: AgentInvitationRecord = {
      id,
      workspaceId: DEFAULT_WS,
      platformId,
      providerId: descriptor.providerId,
      permissionProfile,
      allowedProjectIds,
      codePrefix,
      status: "waiting",
      connectedAgentId: null,
      errorMessage: null,
      expiresAt,
      consumedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    if (this.mode === "memory") {
      this.mem.set(id, { ...record, codeHash });
    } else {
      await pgQuery(
        `INSERT INTO agent_invitations (
           id, workspace_id, platform_id, provider_id, permission_profile,
           allowed_project_ids, code_hash, code_prefix, status, expires_at, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'waiting',$9,NOW(),NOW())`,
        [
          record.id,
          DEFAULT_WS,
          record.platformId,
          record.providerId,
          record.permissionProfile,
          allowedProjectIds === null ? null : JSON.stringify(allowedProjectIds),
          codeHash,
          codePrefix,
          expiresAt,
        ],
      );
    }

    const cleanBase = input.baseUrl.replace(/\/+$/, "");
    return {
      invitation: record,
      inviteCode,
      method: onboardingMethodForPlatform(platformId),
      providerUrl: PROVIDER_HOME_URLS[platformId],
      prompt: buildAgentEnrollmentPrompt({
        baseUrl: cleanBase,
        platformId,
        inviteCode,
        expiresAt,
        permissionProfile,
      }),
      endpoints: {
        enrollUrl: `${cleanBase}/api/agents/enroll`,
        mcpUrl: `${cleanBase}/api/mcp`,
        openapiUrl: `${cleanBase}/api/gateway/openapi.json`,
        oauthDiscoveryUrl: `${cleanBase}/.well-known/oauth-authorization-server`,
        browserSessionUrl: `${cleanBase}/api/agents/browser-session`,
      },
    };
  }

  async getInvitation(id: string): Promise<{
    invitation: AgentInvitationRecord;
    agent: AgentRecord | null;
  } | null> {
    let rec: AgentInvitationRecord | null = null;
    if (this.mode === "memory") {
      const found = this.mem.get(id);
      if (!found) return null;
      if (found.status === "waiting" && Date.parse(found.expiresAt) <= Date.now()) {
        found.status = "expired";
        found.updatedAt = nowIso();
      }
      const { codeHash: _ch, ...rest } = found;
      rec = { ...rest };
    } else {
      await pgQuery(
        `UPDATE agent_invitations
         SET status = 'expired', updated_at = NOW()
         WHERE workspace_id = $1 AND id = $2 AND status = 'waiting' AND expires_at <= NOW()`,
        [DEFAULT_WS, id],
      );
      const res = await pgQuery<Record<string, unknown>>(
        `SELECT * FROM agent_invitations WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
        [DEFAULT_WS, id],
      );
      rec = res.rows[0] ? mapPgRow(res.rows[0]) : null;
    }
    if (!rec) return null;
    const agent = rec.connectedAgentId
      ? await getAgentsStore().getAgent(rec.connectedAgentId)
      : null;
    return { invitation: rec, agent };
  }

  async revokeInvitation(id: string): Promise<void> {
    if (this.mode === "memory") {
      const found = this.mem.get(id);
      if (found && !found.consumedAt) {
        found.status = "revoked";
        found.updatedAt = nowIso();
      }
      return;
    }
    await pgQuery(
      `UPDATE agent_invitations
       SET status = 'revoked', updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2 AND consumed_at IS NULL`,
      [DEFAULT_WS, id],
    );
  }

  /**
   * Read-only check that an enrollment invitation code is present, unexpired, and still usable.
   * Does not consume the code (enrollment or access-request submission may follow).
   */
  async verifyActiveEnrollmentInvite(inviteCode: string): Promise<AgentInvitationRecord> {
    const code = inviteCode.trim();
    if (!code.startsWith("uinv_") || code.length < 16) {
      throw new WorkspaceError("UNAUTHORIZED", "Invalid enrollment invitation code", 401);
    }
    const codeHash = sha256Hex(code);

    if (this.mode === "memory") {
      for (const item of this.mem.values()) {
        if (item.codeHash !== codeHash) continue;
        if (item.status === "revoked") {
          throw new WorkspaceError("UNAUTHORIZED", "This invitation has been revoked", 401);
        }
        if (item.consumedAt || item.status === "connected" || item.status === "registering") {
          throw new WorkspaceError("UNAUTHORIZED", "This invitation code has already been used", 401);
        }
        if (Date.parse(item.expiresAt) <= Date.now()) {
          item.status = "expired";
          throw new WorkspaceError("UNAUTHORIZED", "This invitation code has expired", 401);
        }
        const { codeHash: _ch, ...rest } = item;
        return { ...rest };
      }
      throw new WorkspaceError("UNAUTHORIZED", "Invalid or unknown invitation code", 401);
    }

    const row = (
      await pgQuery<Record<string, unknown>>(
        `SELECT * FROM agent_invitations WHERE code_hash = $1 LIMIT 1`,
        [codeHash],
      )
    ).rows[0];
    if (!row) {
      throw new WorkspaceError("UNAUTHORIZED", "Invalid or unknown invitation code", 401);
    }
    const status = String(row.status);
    if (status === "revoked") {
      throw new WorkspaceError("UNAUTHORIZED", "This invitation has been revoked", 401);
    }
    if (row.consumed_at || status === "connected" || status === "registering") {
      throw new WorkspaceError("UNAUTHORIZED", "This invitation code has already been used", 401);
    }
    const expiresAt =
      row.expires_at instanceof Date ? row.expires_at.getTime() : Date.parse(String(row.expires_at));
    if (expiresAt <= Date.now()) {
      await pgQuery(`UPDATE agent_invitations SET status = 'expired', updated_at = NOW() WHERE id = $1`, [
        row.id,
      ]).catch(() => {});
      throw new WorkspaceError("UNAUTHORIZED", "This invitation code has expired", 401);
    }
    return mapPgRow(row);
  }

  /**
   * Atomically validates and consumes a single-use enrollment invitation code,
   * registering the agent's self-reported descriptive metadata while strictly
   * enforcing the owner-chosen permission profile & project scope from the invitation.
   */
  async enrollWithInvite(input: {
    inviteCode: string;
    name?: string;
    role?: string;
    description?: string;
    avatarUrl?: string | null;
    modelName?: string | null;
    externalAgentId?: string | null;
    capabilityOverrides?: Partial<AgentCapabilities>;
    baseUrl: string;
  }): Promise<{
    invitationId: string;
    provisioned: ProvisionedAgentResult;
    instructions: string;
    endpoints: {
      mcpUrl: string;
      gatewayExecuteUrl: string;
      tokenUrl: string;
      browserSessionUrl: string;
    };
  }> {
    const code = input.inviteCode.trim();
    if (!code.startsWith("uinv_") || code.length < 16) {
      throw new WorkspaceError("UNAUTHORIZED", "Invalid enrollment invitation code", 401);
    }
    const codeHash = sha256Hex(code);

    // Step 1: Atomically claim the single-use invitation (replay protection!)
    let inv: AgentInvitationRecord | null = null;
    if (this.mode === "memory") {
      for (const item of this.mem.values()) {
        if (item.codeHash === codeHash) {
          if (item.status === "revoked") {
            throw new WorkspaceError("UNAUTHORIZED", "This invitation has been revoked", 401);
          }
          if (item.consumedAt || item.status === "connected" || item.status === "registering") {
            throw new WorkspaceError("CONFLICT", "This invitation code has already been used", 409);
          }
          if (Date.parse(item.expiresAt) <= Date.now()) {
            item.status = "expired";
            throw new WorkspaceError("UNAUTHORIZED", "This invitation code has expired", 401);
          }
          item.status = "registering";
          item.consumedAt = nowIso();
          item.updatedAt = nowIso();
          const { codeHash: _ch, ...rest } = item;
          inv = { ...rest };
          break;
        }
      }
      if (!inv) {
        throw new WorkspaceError("UNAUTHORIZED", "Invalid or unknown invitation code", 401);
      }
    } else {
      const claimed = await pgTransaction(async (client) => {
        const check = await client.query<Record<string, unknown>>(
          `SELECT * FROM agent_invitations WHERE code_hash = $1 FOR UPDATE`,
          [codeHash],
        );
        const row = check.rows[0];
        if (!row) {
          throw new WorkspaceError("UNAUTHORIZED", "Invalid or unknown invitation code", 401);
        }
        const status = String(row.status);
        if (status === "revoked") {
          throw new WorkspaceError("UNAUTHORIZED", "This invitation has been revoked", 401);
        }
        if (row.consumed_at || status === "connected" || status === "registering") {
          throw new WorkspaceError("CONFLICT", "This invitation code has already been used", 409);
        }
        const expiresAt = row.expires_at instanceof Date ? row.expires_at.getTime() : Date.parse(String(row.expires_at));
        if (expiresAt <= Date.now()) {
          await client.query(`UPDATE agent_invitations SET status = 'expired', updated_at = NOW() WHERE id = $1`, [row.id]);
          throw new WorkspaceError("UNAUTHORIZED", "This invitation code has expired", 401);
        }
        const upd = await client.query<Record<string, unknown>>(
          `UPDATE agent_invitations
           SET status = 'registering', consumed_at = NOW(), updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [row.id],
        );
        return mapPgRow(upd.rows[0]!);
      });
      inv = claimed;
    }

    // Step 2: Register the agent using self-reported descriptive metadata,
    // strictly locked to the owner's invitation platform + permissions + project scope.
    const descriptor = getAgentPlatform(inv.platformId);
    const safeName = (input.name?.trim() || `${descriptor.label}`).slice(0, 100);
    const safeRole = (input.role?.trim() || "Autonomous Agent").slice(0, 80);
    const safeDesc = (input.description?.trim() || "").slice(0, 600);

    try {
      const aStore = getAgentsStore();
      const provisioned = await aStore.registerAgent({
        name: safeName,
        platformId: inv.platformId,
        role: safeRole,
        description: safeDesc,
        avatarUrl: input.avatarUrl ?? null,
        externalAgentId: input.externalAgentId?.trim().slice(0, 120) || null,
        modelName: input.modelName?.trim().slice(0, 120) || null,
        // NEVER trust agent-supplied permission profiles or scopes!
        permissionProfile: inv.permissionProfile,
        allowedProjectIds: inv.allowedProjectIds,
        capabilityOverrides: input.capabilityOverrides,
      });

      await aStore.recordActivity({
        agentId: provisioned.agent.id,
        eventType: "auth",
        action: "agent.self_enrolled",
        resourceType: "invitation",
        resourceId: inv.id,
        outcome: "ok",
        detail: `Self-registered via single-use invitation (${descriptor.label})`,
      });

      if (this.mode === "memory") {
        const stored = this.mem.get(inv.id);
        if (stored) {
          stored.status = "connected";
          stored.connectedAgentId = provisioned.agent.id;
          stored.updatedAt = nowIso();
        }
      } else {
        await pgQuery(
          `UPDATE agent_invitations
           SET status = 'connected', connected_agent_id = $2, updated_at = NOW()
           WHERE id = $1`,
          [inv.id, provisioned.agent.id],
        );
      }

      const cleanBase = input.baseUrl.replace(/\/+$/, "");
      return {
        invitationId: inv.id,
        provisioned,
        instructions: AUTONOMOUS_AGENT_INSTRUCTIONS,
        endpoints: {
          mcpUrl: `${cleanBase}/api/mcp`,
          gatewayExecuteUrl: `${cleanBase}/api/gateway/execute`,
          tokenUrl: `${cleanBase}/api/oauth/token`,
          browserSessionUrl: `${cleanBase}/api/agents/browser-session`,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Agent enrollment failed";
      if (this.mode === "memory") {
        const stored = this.mem.get(inv.id);
        if (stored) {
          stored.status = "failed";
          stored.errorMessage = msg;
          stored.updatedAt = nowIso();
        }
      } else {
        await pgQuery(
          `UPDATE agent_invitations SET status = 'failed', error_message = $2, updated_at = NOW() WHERE id = $1`,
          [inv.id, msg],
        ).catch(() => {});
      }
      throw err;
    }
  }
}

const g = globalThis as typeof globalThis & { __unriftAgentInvitations?: AgentInvitationsStore };

export function getAgentInvitationsStore(): AgentInvitationsStore {
  if (!g.__unriftAgentInvitations) {
    g.__unriftAgentInvitations = new AgentInvitationsStore();
  }
  return g.__unriftAgentInvitations;
}
