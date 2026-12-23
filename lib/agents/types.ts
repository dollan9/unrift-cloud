/** UNRIFT Agent — Canonical persistent autonomous agent workforce types. */

import type { PermissionProfile } from "@/lib/workspace/types";

export type AgentPlatformId =
  | "chatgpt-dots"
  | "muse"
  | "gemini-agent"
  | "grok-agent"
  | "claude-agent"
  | "custom-agent";

export type AgentProviderId =
  | "openai"
  | "muse"
  | "google"
  | "xai"
  | "anthropic"
  | "custom";

export type AgentAuthState =
  | "pending"
  | "authorized"
  | "expired"
  | "suspended"
  | "revoked";

export type AgentConnectionState =
  | "registered"
  | "connected"
  | "idle"
  | "disconnected"
  | "suspended"
  | "revoked"
  | "unknown";

export type ResourceLocality = "cloud" | "synced" | "local_only";

export interface AgentCapabilities {
  remoteMcp: boolean;
  authenticatedApi: boolean;
  persistentCredentials: boolean;
  browserAccess: boolean;
  backgroundExecution: boolean;
  scheduledExecution: boolean;
  remoteActivation: boolean;
  taskRetrieval: boolean;
  agentMetadata: boolean;
  eventReporting: boolean;
  bidirectionalCommunication: boolean;
}

export interface AgentPlatformDescriptor {
  id: AgentPlatformId;
  label: string;
  providerId: AgentProviderId;
  providerName: string;
  logoSlug: string;
  supportLevel: "verified" | "partial" | "limited";
  summary: string;
  protocolNote: string;
  limitationNote: string;
  defaultCapabilities: AgentCapabilities;
  preferredMethods: ("remote-mcp" | "api" | "oauth")[];
}

export interface AgentRecord {
  id: string;
  workspaceId: string;
  connectionId: string | null;
  assistantId: string | null;
  name: string;
  providerId: AgentProviderId;
  providerName: string;
  platformId: AgentPlatformId;
  platformLabel: string;
  externalAgentId: string | null;
  modelName: string | null;
  role: string;
  description: string;
  avatarUrl: string | null;
  hasCustomAvatar: boolean;
  permissionProfile: PermissionProfile;
  scopes: string[];
  /** null means all authorized workspace projects. */
  allowedProjectIds: string[] | null;
  capabilityProfile: AgentCapabilities;
  authState: AgentAuthState;
  connectionState: AgentConnectionState;
  currentTaskId: string | null;
  lastActivityAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentBrowserSessionRecord {
  id: string;
  workspaceId: string;
  agentId: string;
  connectionId: string | null;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string;
  createdAt: string;
}

export interface AgentExecutionInstance {
  id: string;
  workspaceId: string;
  agentId: string;
  taskId: string | null;
  projectId: string | null;
  status: "running" | "waiting" | "completed" | "failed" | "suspended" | "unknown";
  summary: string;
  checkpointId: string | null;
  startedAt: string;
  endedAt: string | null;
  lastHeartbeatAt: string;
}

export interface AgentPrivateMemory {
  id: string;
  workspaceId: string;
  agentId: string;
  projectId: string | null;
  title: string;
  content: string;
  category: string;
  tags: string[];
  promotedIntelligenceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentActivityEvent {
  id: string;
  workspaceId: string;
  agentId: string;
  executionId: string | null;
  eventType: string;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  projectId: string | null;
  outcome: "ok" | "denied" | "error" | "info";
  detail: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export type AgentMessageKind =
  | "message"
  | "collaboration"
  | "review_request"
  | "delegation"
  | "handoff"
  | "blocker"
  | "finding";

export interface AgentMessageRecord {
  id: string;
  workspaceId: string;
  fromAgentId: string | null;
  fromName: string;
  toAgentId: string | null;
  projectId: string | null;
  taskId: string | null;
  handoffId: string | null;
  kind: AgentMessageKind;
  subject: string;
  body: string;
  status: "open" | "acknowledged" | "completed" | "declined";
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AgentAccessRequest {
  id: string;
  workspaceId: string;
  requestedName: string;
  providerId: AgentProviderId;
  platformId: AgentPlatformId;
  externalAgentId: string | null;
  role: string;
  description: string;
  requestedProfile: PermissionProfile;
  requestedScopes: string[];
  requestedProjectIds: string[] | null;
  callbackInfo: string | null;
  status: "pending" | "approved" | "rejected" | "expired";
  approvedAgentId: string | null;
  decidedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface ProvisionedAgentResult {
  agent: AgentRecord;
  connectionId: string;
  /** Shown ONCE upon registration or credential rotation. */
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: string;
}
