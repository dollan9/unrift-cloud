export type ConnectProviderKind =
  | "native"
  | "remote_mcp"
  | "apis_guru"
  | "nango_oss"
  | "composio"
  | "nango"
  | "custom_http"
  | "local_mcp";

export type ConnectMaintenanceClass =
  | "official_provider"
  | "official_remote_mcp"
  | "third_party_official_api"
  | "community"
  | "custom"
  | "experimental";

export type ConnectAuthMethod =
  | "oauth2"
  | "api_key"
  | "bearer"
  | "pat"
  | "service_account"
  | "remote_mcp_oauth"
  | "composio_managed"
  | "nango_managed"
  | "webhook_secret"
  | "none";

export type ConnectAccountStatus =
  | "available"
  | "authorization_required"
  | "connecting"
  | "connected"
  | "degraded"
  | "expired"
  | "rate_limited"
  | "revoked"
  | "disabled"
  | "unsupported"
  | "configuration_required"
  | "unknown";

export type ConnectAccessMode =
  | "all_assistants"
  | "selected_assistants"
  | "selected_projects"
  | "read_only"
  | "read_write"
  | "custom"
  | "disabled";

export type ConnectCategory =
  | "development"
  | "source_control"
  | "cloud_infrastructure"
  | "communication"
  | "email"
  | "calendar"
  | "productivity"
  | "documents"
  | "storage"
  | "design"
  | "project_management"
  | "databases"
  | "analytics"
  | "automation"
  | "social_media"
  | "video"
  | "research"
  | "business"
  | "finance"
  | "customer_support"
  | "ai_services"
  | "local_software"
  | "custom";

export interface ConnectActionDefinition {
  /** Stable namespaced identifier, e.g. "github.issues.list" */
  id: string;
  appSlug: string;
  name: string;
  title: string;
  description: string;
  access: "read" | "write" | "destructive";
  idempotent: boolean;
  inputSchema: Record<string, unknown>;
  /** Optional HTTP execution template for native/custom/OpenAPI actions */
  http?: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    path: string;
    queryParams?: string[];
    bodyParams?: string[];
    headers?: Record<string, string>;
    graphqlQuery?: string;
  };
  /** Upstream Composio/Nango/Remote MCP tool name if different from `name` */
  upstreamToolName?: string;
}

export interface ConnectCatalogApp {
  slug: string;
  name: string;
  description: string;
  category: ConnectCategory;
  categories: ConnectCategory[];
  providerKind: ConnectProviderKind;
  sources?: string[];
  maintenanceClass: ConnectMaintenanceClass;
  authMethods: ConnectAuthMethod[];
  managedAuthAvailable: boolean;
  requiresCustomOAuthNote?: string;
  logoUrl?: string | null;
  docsUrl?: string | null;
  apiBaseUrl?: string | null;
  remoteMcpUrl?: string | null;
  openapiSpecUrl?: string | null;
  popularityScore?: number;
  metadata?: Record<string, unknown>;
  actionCount: number;
  actions: ConnectActionDefinition[];
  recommended?: boolean;
  updatedAt: string;
}

export interface ConnectAccountSecretPayload {
  accessToken?: string;
  refreshToken?: string;
  apiKey?: string;
  tokenType?: string;
  headerName?: string;
  headerPrefix?: string;
  webhookSecret?: string;
  extraHeaders?: Record<string, string>;
  oauthClientId?: string;
  oauthClientSecret?: string;
  tokenUrl?: string;
  endpointUrl?: string;
}

export interface SafeConnectAccount {
  id: string;
  workspaceId: string;
  appSlug: string;
  appName: string;
  providerKind: ConnectProviderKind;
  label: string;
  accountIdentifier: string;
  isDefault: boolean;
  status: ConnectAccountStatus;
  authMethod: ConnectAuthMethod;
  externalConnectionId: string | null;
  tokenExpiresAt: string | null;
  scopes: string[];
  accessMode: ConnectAccessMode;
  allowedAssistantIds: string[] | null;
  allowedProjectIds: string[] | null;
  allowedActions: string[] | null;
  deniedActions: string[];
  enabled: boolean;
  lastVerifiedAt: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  requestCount: number;
  errorCount: number;
  metadata: Record<string, unknown>;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  hasCredentials: boolean;
}

export interface ConnectProviderRecord {
  id: string;
  workspaceId: string;
  kind: ConnectProviderKind;
  label: string;
  baseUrl: string | null;
  enabled: boolean;
  status: "connected" | "unconfigured" | "degraded" | "error";
  configured: boolean;
  lastSyncedAt: string | null;
  catalogAppCount: number;
  catalogActionCount: number;
  lastError: string | null;
  updatedAt: string;
}

export interface ConnectWorkspacePolicy {
  workspaceId: string;
  autoShareWithAssistants: boolean;
  defaultAccessMode: ConnectAccessMode;
  requireApprovalForDestructive: boolean;
  maxExecutionsPerMinute: number;
  monthlyExecutionBudget: number;
  updatedAt: string;
}

export interface ConnectCustomConnector {
  id: string;
  workspaceId: string;
  slug: string;
  name: string;
  description: string;
  kind: "remote_mcp" | "local_mcp" | "openapi" | "rest" | "graphql" | "webhook";
  category: ConnectCategory;
  endpointUrl: string;
  authMethod: ConnectAuthMethod;
  version: string;
  actions: ConnectActionDefinition[];
  openapiSpecSummary: Record<string, unknown> | null;
  enabled: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectProjectBinding {
  id: string;
  workspaceId: string;
  projectId: string;
  accountId: string;
  appSlug: string;
  resourceType: string;
  resourceId: string;
  resourceLabel: string;
  resourceUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectExecutionRecord {
  id: string;
  workspaceId: string;
  idempotencyKey: string | null;
  assistantId: string;
  assistantName: string;
  projectId: string | null;
  accountId: string | null;
  appSlug: string;
  actionName: string;
  providerKind: ConnectProviderKind;
  status: "ok" | "error" | "denied" | "rate_limited";
  unriftOverheadMs: number;
  externalLatencyMs: number;
  errorCode: string | null;
  summary: string;
  createdAt: string;
}

export interface ConnectWebhookEventRecord {
  id: string;
  workspaceId: string;
  connectorSlug: string;
  deliveryId: string;
  eventType: string;
  verified: boolean;
  status: "received" | "processed" | "failed" | "dead_letter";
  retryCount: number;
  payloadSummary: Record<string, unknown>;
  error: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface ConnectExecutionResult {
  ok: boolean;
  executionId: string;
  appSlug: string;
  actionId: string;
  accountId: string;
  accountLabel: string;
  providerKind: ConnectProviderKind;
  idempotentReplay: boolean;
  unriftOverheadMs: number;
  externalLatencyMs: number;
  /** Explicitly marks external data as untrusted to prevent prompt injection escalation. */
  untrustedExternalContent: true;
  data: unknown;
  error?: string;
}
