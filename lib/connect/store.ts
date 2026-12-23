import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NATIVE_CONNECT_CATALOG } from "@/lib/connect/catalog-native";
import { decryptCredentials, encryptCredentials } from "@/lib/connect/crypto";
import { safeExternalFetch } from "@/lib/connect/ssrf";
import { parseOpenApiSpecToActions } from "@/lib/connect/providers/custom-http";
import { composioFetchCatalog, composioFetchToolkitActions } from "@/lib/connect/providers/composio";
import { nangoFetchIntegrations } from "@/lib/connect/providers/nango";
import {
  fetchApisGuruCatalog,
  fetchNangoOpenSourceProviders,
  fetchOfficialMcpRegistryCatalog,
} from "@/lib/connect/providers/public-registries";
import { remoteMcpDiscoverTools } from "@/lib/connect/providers/remote-mcp";
import { assertSafeExternalUrl } from "@/lib/connect/ssrf";
import type {
  ConnectAccessMode,
  ConnectAccountSecretPayload,
  ConnectAccountStatus,
  ConnectActionDefinition,
  ConnectAuthMethod,
  ConnectCatalogApp,
  ConnectCategory,
  ConnectCustomConnector,
  ConnectExecutionRecord,
  ConnectProjectBinding,
  ConnectProviderKind,
  ConnectProviderRecord,
  ConnectWebhookEventRecord,
  ConnectWorkspacePolicy,
  SafeConnectAccount,
} from "@/lib/connect/types";
import { isPostgresConfigured, pgQuery, pgTransaction } from "@/lib/storage/pg";
import { redactSecrets, sha256Hex, slugify } from "@/lib/workspace/security";
import { WorkspaceError } from "@/lib/workspace/types";

export const DEFAULT_WS = "ws_default";

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : String(d);
}

interface InternalAccount extends SafeConnectAccount {
  encryptedCredentials: string | null;
}

interface InternalProvider extends ConnectProviderRecord {
  encryptedConfig: string | null;
}

interface MemoryState {
  policy: ConnectWorkspacePolicy;
  providers: Map<string, InternalProvider>;
  catalog: Map<string, ConnectCatalogApp>;
  accounts: Map<string, InternalAccount>;
  customConnectors: Map<string, ConnectCustomConnector>;
  bindings: Map<string, ConnectProjectBinding>;
  executions: ConnectExecutionRecord[];
  cachedExecByKey: Map<string, { executionId: string; data: unknown }>;
  webhooks: ConnectWebhookEventRecord[];
  oauthStates: Map<string, { appSlug: string; providerKind: ConnectProviderKind; label: string; redirectUri: string; codeVerifier?: string; expiresAt: number; used: boolean }>;
}

function createInitialMemoryState(): MemoryState {
  const now = new Date().toISOString();
  const providers = new Map<string, InternalProvider>([
    [
      "prv_native",
      {
        id: "prv_native",
        workspaceId: DEFAULT_WS,
        kind: "native",
        label: "UNRIFT Official Verified APIs",
        baseUrl: null,
        encryptedConfig: null,
        enabled: true,
        status: "connected",
        configured: true,
        lastSyncedAt: now,
        catalogAppCount: NATIVE_CONNECT_CATALOG.length,
        catalogActionCount: NATIVE_CONNECT_CATALOG.reduce((s, a) => s + a.actions.length, 0),
        lastError: null,
        updatedAt: now,
      },
    ],
    [
      "prv_remote_mcp",
      {
        id: "prv_remote_mcp",
        workspaceId: DEFAULT_WS,
        kind: "remote_mcp",
        label: "Official MCP Registry (registry.modelcontextprotocol.io)",
        baseUrl: "https://registry.modelcontextprotocol.io/v0.1/servers",
        encryptedConfig: null,
        enabled: true,
        status: "connected",
        configured: true,
        lastSyncedAt: null,
        catalogAppCount: NATIVE_CONNECT_CATALOG.filter((a) => Boolean(a.remoteMcpUrl)).length,
        catalogActionCount: 0,
        lastError: null,
        updatedAt: now,
      },
    ],
    [
      "prv_apis_guru",
      {
        id: "prv_apis_guru",
        workspaceId: DEFAULT_WS,
        kind: "apis_guru",
        label: "OpenAPI Directory (api.apis.guru)",
        baseUrl: "https://api.apis.guru/v2/list.json",
        encryptedConfig: null,
        enabled: true,
        status: "connected",
        configured: true,
        lastSyncedAt: null,
        catalogAppCount: 0,
        catalogActionCount: 0,
        lastError: null,
        updatedAt: now,
      },
    ],
    [
      "prv_nango_oss",
      {
        id: "prv_nango_oss",
        workspaceId: DEFAULT_WS,
        kind: "nango_oss",
        label: "Nango Open-Source Integration Templates",
        baseUrl: "https://raw.githubusercontent.com/NangoHQ/nango/master/packages/providers/providers.yaml",
        encryptedConfig: null,
        enabled: true,
        status: "connected",
        configured: true,
        lastSyncedAt: null,
        catalogAppCount: 0,
        catalogActionCount: 0,
        lastError: null,
        updatedAt: now,
      },
    ],
    [
      "prv_composio",
      {
        id: "prv_composio",
        workspaceId: DEFAULT_WS,
        kind: "composio",
        label: "Composio (Managed OAuth · 2,000+ Toolkits)",
        baseUrl: "https://backend.composio.dev/api/v3",
        encryptedConfig: null,
        enabled: true,
        status: process.env.COMPOSIO_API_KEY?.trim() ? "connected" : "unconfigured",
        configured: Boolean(process.env.COMPOSIO_API_KEY?.trim()),
        lastSyncedAt: null,
        catalogAppCount: 0,
        catalogActionCount: 0,
        lastError: null,
        updatedAt: now,
      },
    ],
    [
      "prv_nango",
      {
        id: "prv_nango",
        workspaceId: DEFAULT_WS,
        kind: "nango",
        label: "Nango (Managed & Self-Hosted OAuth · 1,800+ APIs)",
        baseUrl: process.env.NANGO_HOST?.trim() || "https://api.nango.dev",
        encryptedConfig: null,
        enabled: true,
        status: process.env.NANGO_SECRET_KEY?.trim() ? "connected" : "unconfigured",
        configured: Boolean(process.env.NANGO_SECRET_KEY?.trim()),
        lastSyncedAt: null,
        catalogAppCount: 0,
        catalogActionCount: 0,
        lastError: null,
        updatedAt: now,
      },
    ],
  ]);

  return {
    policy: {
      workspaceId: DEFAULT_WS,
      autoShareWithAssistants: true,
      defaultAccessMode: "read_write",
      requireApprovalForDestructive: true,
      maxExecutionsPerMinute: 120,
      monthlyExecutionBudget: 50_000,
      updatedAt: now,
    },
    providers,
    catalog: new Map(NATIVE_CONNECT_CATALOG.map((app) => [app.slug, structuredClone(app)])),
    accounts: new Map(),
    customConnectors: new Map(),
    bindings: new Map(),
    executions: [],
    cachedExecByKey: new Map(),
    webhooks: [],
    oauthStates: new Map(),
  };
}

function toSafeAccount(a: InternalAccount): SafeConnectAccount {
  const { encryptedCredentials, ...rest } = a;
  return { ...rest, hasCredentials: Boolean(encryptedCredentials) };
}

function toSafeProvider(p: InternalProvider): ConnectProviderRecord {
  const { encryptedConfig, ...rest } = p;
  return { ...rest, configured: rest.configured || Boolean(encryptedConfig) };
}

function mapPgAccount(r: Record<string, unknown>): InternalAccount {
  const encryptedCredentials = (r.encrypted_credentials as string | null) ?? null;
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    appSlug: String(r.app_slug),
    appName: String(r.app_name),
    providerKind: r.provider_kind as ConnectProviderKind,
    label: String(r.label),
    accountIdentifier: String(r.account_identifier ?? ""),
    isDefault: Boolean(r.is_default),
    status: r.status as ConnectAccountStatus,
    authMethod: r.auth_method as ConnectAuthMethod,
    externalConnectionId: (r.external_connection_id as string | null) ?? null,
    tokenExpiresAt: toIso(r.token_expires_at as Date | string | null),
    scopes: Array.isArray(r.scopes) ? r.scopes.map(String) : [],
    accessMode: r.access_mode as ConnectAccessMode,
    allowedAssistantIds: Array.isArray(r.allowed_assistant_ids) ? r.allowed_assistant_ids.map(String) : null,
    allowedProjectIds: Array.isArray(r.allowed_project_ids) ? r.allowed_project_ids.map(String) : null,
    allowedActions: Array.isArray(r.allowed_actions) ? r.allowed_actions.map(String) : null,
    deniedActions: Array.isArray(r.denied_actions) ? r.denied_actions.map(String) : [],
    enabled: Boolean(r.enabled),
    lastVerifiedAt: toIso(r.last_verified_at as Date | string | null),
    lastUsedAt: toIso(r.last_used_at as Date | string | null),
    lastError: (r.last_error as string | null) ?? null,
    requestCount: Number(r.request_count ?? 0),
    errorCount: Number(r.error_count ?? 0),
    metadata: (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Record<string, unknown>,
    revokedAt: toIso(r.revoked_at as Date | string | null),
    createdAt: toIso(r.created_at as Date | string) ?? new Date().toISOString(),
    updatedAt: toIso(r.updated_at as Date | string) ?? new Date().toISOString(),
    hasCredentials: Boolean(encryptedCredentials),
    encryptedCredentials,
  };
}

export class ConnectStore {
  readonly mode: "postgres" | "memory";
  private mem: MemoryState;
  private seededPg = false;
  private publicSyncInFlight: Promise<{ syncedApps: number; providersSynced: string[]; errors: Record<string, string> }> | null = null;

  constructor(forceMemory = false) {
    this.mode = !forceMemory && isPostgresConfigured() ? "postgres" : "memory";
    this.mem = createInitialMemoryState();
  }

  private async ensurePgDefaults(): Promise<void> {
    if (this.mode !== "postgres" || this.seededPg) return;
    const now = new Date().toISOString();
    const defaults: Array<[string, ConnectProviderKind, string, string | null, string, number, number]> = [
      ["prv_native", "native", "UNRIFT Official Verified APIs", null, "connected", NATIVE_CONNECT_CATALOG.length, NATIVE_CONNECT_CATALOG.reduce((s, a) => s + a.actions.length, 0)],
      ["prv_remote_mcp", "remote_mcp", "Official MCP Registry (registry.modelcontextprotocol.io)", "https://registry.modelcontextprotocol.io/v0.1/servers", "connected", NATIVE_CONNECT_CATALOG.filter((a) => Boolean(a.remoteMcpUrl)).length, 0],
      ["prv_apis_guru", "apis_guru", "OpenAPI Directory (api.apis.guru)", "https://api.apis.guru/v2/list.json", "connected", 0, 0],
      ["prv_nango_oss", "nango_oss", "Nango Open-Source Integration Templates", "https://raw.githubusercontent.com/NangoHQ/nango/master/packages/providers/providers.yaml", "connected", 0, 0],
      ["prv_composio", "composio", "Composio (Managed OAuth · 2,000+ Toolkits)", "https://backend.composio.dev/api/v3", process.env.COMPOSIO_API_KEY?.trim() ? "connected" : "unconfigured", 0, 0],
      ["prv_nango", "nango", "Nango Cloud (Managed OAuth · 1,800+ APIs)", process.env.NANGO_HOST?.trim() || "https://api.nango.dev", process.env.NANGO_SECRET_KEY?.trim() ? "connected" : "unconfigured", 0, 0],
    ];
    for (const [id, kind, label, baseUrl, status, appCount, actionCount] of defaults) {
      await pgQuery(
        `INSERT INTO connect_providers (id, workspace_id, kind, label, base_url, status, catalog_app_count, catalog_action_count, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [id, DEFAULT_WS, kind, label, baseUrl, status, appCount, actionCount, status === "connected" ? now : null],
      );
    }
    this.seededPg = true;
    // Always ensure baseline native verified apps exist in connect_catalog_cache (fast batched upsert).
    await this.upsertCatalogApps(NATIVE_CONNECT_CATALOG);
  }

  // ── Policy ────────────────────────────────────────────────────────────────
  async getPolicy(): Promise<ConnectWorkspacePolicy> {
    if (this.mode === "memory") return structuredClone(this.mem.policy);
    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM connect_policies WHERE workspace_id = $1 LIMIT 1`,
      [DEFAULT_WS],
    );
    const r = res.rows[0];
    if (!r) return structuredClone(this.mem.policy);
    return {
      workspaceId: String(r.workspace_id),
      autoShareWithAssistants: Boolean(r.auto_share_with_assistants),
      defaultAccessMode: r.default_access_mode as ConnectAccessMode,
      requireApprovalForDestructive: Boolean(r.require_approval_for_destructive),
      maxExecutionsPerMinute: Number(r.max_executions_per_minute ?? 120),
      monthlyExecutionBudget: Number(r.monthly_execution_budget ?? 50_000),
      updatedAt: toIso(r.updated_at as Date | string) ?? new Date().toISOString(),
    };
  }

  async updatePolicy(patch: Partial<Omit<ConnectWorkspacePolicy, "workspaceId" | "updatedAt">>): Promise<ConnectWorkspacePolicy> {
    const current = await this.getPolicy();
    const next: ConnectWorkspacePolicy = {
      ...current,
      autoShareWithAssistants:
        typeof patch.autoShareWithAssistants === "boolean" ? patch.autoShareWithAssistants : current.autoShareWithAssistants,
      defaultAccessMode: patch.defaultAccessMode ?? current.defaultAccessMode,
      requireApprovalForDestructive:
        typeof patch.requireApprovalForDestructive === "boolean"
          ? patch.requireApprovalForDestructive
          : current.requireApprovalForDestructive,
      maxExecutionsPerMinute:
        typeof patch.maxExecutionsPerMinute === "number"
          ? Math.max(1, Math.min(10_000, Math.round(patch.maxExecutionsPerMinute)))
          : current.maxExecutionsPerMinute,
      monthlyExecutionBudget:
        typeof patch.monthlyExecutionBudget === "number"
          ? Math.max(100, Math.min(10_000_000, Math.round(patch.monthlyExecutionBudget)))
          : current.monthlyExecutionBudget,
      updatedAt: new Date().toISOString(),
    };
    if (this.mode === "memory") {
      this.mem.policy = next;
      return structuredClone(next);
    }
    await pgQuery(
      `INSERT INTO connect_policies (
         workspace_id, auto_share_with_assistants, default_access_mode,
         require_approval_for_destructive, max_executions_per_minute, monthly_execution_budget, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT (workspace_id) DO UPDATE SET
         auto_share_with_assistants = EXCLUDED.auto_share_with_assistants,
         default_access_mode = EXCLUDED.default_access_mode,
         require_approval_for_destructive = EXCLUDED.require_approval_for_destructive,
         max_executions_per_minute = EXCLUDED.max_executions_per_minute,
         monthly_execution_budget = EXCLUDED.monthly_execution_budget,
         updated_at = NOW()`,
      [
        DEFAULT_WS,
        next.autoShareWithAssistants,
        next.defaultAccessMode,
        next.requireApprovalForDestructive,
        next.maxExecutionsPerMinute,
        next.monthlyExecutionBudget,
      ],
    );
    return next;
  }

  // ── Providers (Composio, Nango, Native, Remote MCP) ───────────────────────
  async listProviders(): Promise<ConnectProviderRecord[]> {
    if (this.mode === "memory") {
      return [...this.mem.providers.values()].map(toSafeProvider);
    }
    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM connect_providers WHERE workspace_id = $1 ORDER BY id ASC`,
      [DEFAULT_WS],
    );
    return res.rows.map((r) => {
      const kind = r.kind as ConnectProviderKind;
      const envReady =
        (kind === "composio" && Boolean(process.env.COMPOSIO_API_KEY?.trim())) ||
        (kind === "nango" && Boolean(process.env.NANGO_SECRET_KEY?.trim()));
      const configured =
        kind === "native" ||
        kind === "remote_mcp" ||
        kind === "apis_guru" ||
        kind === "nango_oss" ||
        Boolean(r.encrypted_config) ||
        envReady;
      return {
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        kind,
        label: String(r.label),
        baseUrl: (r.base_url as string | null) ?? null,
        enabled: Boolean(r.enabled),
        status: (configured && r.status === "unconfigured" ? "connected" : r.status) as ConnectProviderRecord["status"],
        configured,
        lastSyncedAt: toIso(r.last_synced_at as Date | string | null),
        catalogAppCount: Number(r.catalog_app_count ?? 0),
        catalogActionCount: Number(r.catalog_action_count ?? 0),
        lastError: (r.last_error as string | null) ?? null,
        updatedAt: toIso(r.updated_at as Date | string) ?? new Date().toISOString(),
      };
    });
  }

  async getProviderSecret(kind: "composio" | "nango"): Promise<{ apiKey: string; baseUrl?: string } | null> {
    if (kind === "composio" && process.env.COMPOSIO_API_KEY?.trim()) {
      return { apiKey: process.env.COMPOSIO_API_KEY.trim(), baseUrl: process.env.COMPOSIO_BASE_URL?.trim() };
    }
    if (kind === "nango" && process.env.NANGO_SECRET_KEY?.trim()) {
      return { apiKey: process.env.NANGO_SECRET_KEY.trim(), baseUrl: process.env.NANGO_HOST?.trim() };
    }
    const id = `prv_${kind}`;
    let encrypted: string | null = null;
    let baseUrl: string | undefined;
    if (this.mode === "memory") {
      const p = this.mem.providers.get(id);
      encrypted = p?.encryptedConfig ?? null;
      baseUrl = p?.baseUrl ?? undefined;
    } else {
      await this.ensurePgDefaults();
      const res = await pgQuery<{ encrypted_config: string | null; base_url: string | null }>(
        `SELECT encrypted_config, base_url FROM connect_providers WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
        [id, DEFAULT_WS],
      );
      encrypted = res.rows[0]?.encrypted_config ?? null;
      baseUrl = res.rows[0]?.base_url ?? undefined;
    }
    if (!encrypted) return null;
    const decoded = decryptCredentials<{ apiKey?: string }>(encrypted, `${DEFAULT_WS}:provider:${id}`);
    if (!decoded.apiKey) return null;
    return { apiKey: decoded.apiKey, baseUrl };
  }

  async configureProvider(input: {
    kind: "composio" | "nango";
    apiKey: string;
    baseUrl?: string;
    syncCatalog?: boolean;
  }): Promise<ConnectProviderRecord> {
    const id = `prv_${input.kind}`;
    const apiKey = input.apiKey.trim();
    if (!apiKey) throw new WorkspaceError("VALIDATION", "Provider API key is required", 400);
    const baseUrl = input.baseUrl?.trim()
      ? assertSafeExternalUrl(input.baseUrl.trim()).toString().replace(/\/+$/, "")
      : input.kind === "composio"
        ? "https://backend.composio.dev/api/v3"
        : "https://api.nango.dev";

    const encrypted = encryptCredentials({ apiKey }, `${DEFAULT_WS}:provider:${id}`);
    if (this.mode === "memory") {
      const prev = this.mem.providers.get(id);
      if (!prev) throw new WorkspaceError("NOT_FOUND", `Unknown provider: ${input.kind}`, 404);
      prev.baseUrl = baseUrl;
      prev.encryptedConfig = encrypted;
      prev.configured = true;
      prev.status = "connected";
      prev.lastError = null;
      prev.updatedAt = new Date().toISOString();
    } else {
      await this.ensurePgDefaults();
      await pgQuery(
        `UPDATE connect_providers
         SET base_url = $3, encrypted_config = $4, status = 'connected', last_error = NULL, updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2`,
        [id, DEFAULT_WS, baseUrl, encrypted],
      );
    }

    if (input.syncCatalog !== false) {
      await this.syncProviderCatalog(input.kind);
    }
    const list = await this.listProviders();
    return list.find((p) => p.id === id)!;
  }

  private mergeAppRecords(a: ConnectCatalogApp, b: ConnectCatalogApp): ConnectCatalogApp {
    const pick = <T,>(x: T | null | undefined, y: T | null | undefined): T | null =>
      x !== undefined && x !== null && String(x) !== "" ? x : (y ?? null);

    // Prefer native logoUrl if it is local /brands/*.svg, else keep existing or take non-null HTTPS logo
    const logoUrl =
      a.logoUrl?.startsWith("/brands/")
        ? a.logoUrl
        : b.logoUrl?.startsWith("/brands/")
          ? b.logoUrl
          : pick(a.logoUrl, b.logoUrl);

    const sources = Array.from(
      new Set<ConnectProviderKind>([
        ...((a.sources ?? [a.providerKind]) as ConnectProviderKind[]),
        ...((b.sources ?? [b.providerKind]) as ConnectProviderKind[]),
      ]),
    );

    const categories = Array.from(
      new Set<ConnectCategory>([...(a.categories ?? [a.category]), ...(b.categories ?? [b.category])]),
    );

    const authMethods = Array.from(
      new Set<ConnectAuthMethod>([...a.authMethods, ...b.authMethods]),
    );

    // Merge unique actions by action name (native actions win on collision)
    const actionMap = new Map<string, ConnectActionDefinition>();
    for (const act of b.actions ?? []) actionMap.set(act.name, act);
    for (const act of a.actions ?? []) actionMap.set(act.name, act);
    const mergedActions = [...actionMap.values()];

    const primaryIsNative = a.providerKind === "native";
    const base = primaryIsNative ? a : b.providerKind === "native" ? b : a;

    return {
      ...base,
      description:
        base.description && base.description.length >= (b.description?.length ?? 0)
          ? base.description
          : pick(a.description, b.description) ?? "",
      category: base.category,
      categories,
      providerKind: base.providerKind,
      sources,
      maintenanceClass:
        a.maintenanceClass === "official_provider" || b.maintenanceClass === "official_provider"
          ? "official_provider"
          : base.maintenanceClass,
      authMethods,
      managedAuthAvailable: a.managedAuthAvailable || b.managedAuthAvailable,
      recommended: Boolean(a.recommended || b.recommended),
      logoUrl,
      docsUrl: pick(a.docsUrl, b.docsUrl),
      apiBaseUrl: pick(a.apiBaseUrl, b.apiBaseUrl),
      remoteMcpUrl: pick(a.remoteMcpUrl, b.remoteMcpUrl),
      openapiSpecUrl: pick(a.openapiSpecUrl, b.openapiSpecUrl),
      popularityScore: Math.max(a.popularityScore ?? 0, b.popularityScore ?? 0),
      metadata: {
        ...(b.metadata ?? {}),
        ...(a.metadata ?? {}),
        upstreamSources: sources,
        openapiSpecUrl: pick(a.openapiSpecUrl, b.openapiSpecUrl),
      },
      actionCount: Math.max(a.actionCount ?? 0, b.actionCount ?? 0, mergedActions.length),
      actions: mergedActions,
      updatedAt: b.updatedAt > a.updatedAt ? b.updatedAt : a.updatedAt,
    };
  }

  private mapPgCatalogRow(r: Record<string, unknown>): ConnectCatalogApp {
    const meta = (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Record<string, unknown>;
    const actions = Array.isArray(r.actions_json) ? (r.actions_json as ConnectActionDefinition[]) : [];
    const providerKind = r.provider_kind as ConnectProviderKind;
    const rawSources = Array.isArray(meta.upstreamSources)
      ? (meta.upstreamSources as ConnectProviderKind[])
      : [providerKind];
    return {
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description ?? ""),
      category: r.category as ConnectCategory,
      categories: Array.isArray(r.categories) ? (r.categories as ConnectCategory[]) : [r.category as ConnectCategory],
      providerKind,
      sources: rawSources,
      maintenanceClass: r.maintenance_class as ConnectCatalogApp["maintenanceClass"],
      authMethods: Array.isArray(r.auth_methods) ? (r.auth_methods as ConnectAuthMethod[]) : ["oauth2"],
      managedAuthAvailable: Boolean(r.managed_auth_available),
      recommended: Number(r.popularity_score ?? 0) >= 85 || providerKind === "native",
      logoUrl: (r.logo_url as string | null) ?? null,
      docsUrl: (r.docs_url as string | null) ?? null,
      apiBaseUrl: (r.api_base_url as string | null) ?? null,
      remoteMcpUrl: (r.remote_mcp_url as string | null) ?? null,
      openapiSpecUrl: typeof meta.openapiSpecUrl === "string" ? meta.openapiSpecUrl : null,
      popularityScore: Number(r.popularity_score ?? 0),
      metadata: meta,
      actionCount: Math.max(Number(r.action_count ?? 0), actions.length),
      actions,
      updatedAt: toIso(r.updated_at as Date | string) ?? new Date().toISOString(),
    };
  }

  async syncPublicRegistries(options?: {
    sources?: Array<"remote_mcp" | "apis_guru" | "nango_oss">;
  }): Promise<{ syncedApps: number; providersSynced: string[]; errors: Record<string, string> }> {
    if (this.publicSyncInFlight) {
      return this.publicSyncInFlight;
    }

    const run = async () => {
      await this.ensurePgDefaults();
      const requested = options?.sources ?? ["remote_mcp", "apis_guru", "nango_oss"];
      const errors: Record<string, string> = {};
      const providersSynced: string[] = [];
      const collected: ConnectCatalogApp[] = [...NATIVE_CONNECT_CATALOG];

      const tasks: Array<
        Promise<{
          kind: "remote_mcp" | "apis_guru" | "nango_oss";
          labelId: string;
          apps: ConnectCatalogApp[];
          totalUpstream: number;
        }>
      > = [];

      if (requested.includes("remote_mcp")) {
        tasks.push(
          fetchOfficialMcpRegistryCatalog(25).then((res) => ({
            kind: "remote_mcp" as const,
            labelId: "prv_remote_mcp",
            apps: res.apps,
            totalUpstream: res.totalUpstream,
          })),
        );
      }
      if (requested.includes("apis_guru")) {
        tasks.push(
          fetchApisGuruCatalog().then((res) => ({
            kind: "apis_guru" as const,
            labelId: "prv_apis_guru",
            apps: res.apps,
            totalUpstream: res.totalUpstream,
          })),
        );
      }
      if (requested.includes("nango_oss")) {
        tasks.push(
          fetchNangoOpenSourceProviders().then((res) => ({
            kind: "nango_oss" as const,
            labelId: "prv_nango_oss",
            apps: res.apps,
            totalUpstream: res.totalUpstream,
          })),
        );
      }

      const settled = await Promise.allSettled(tasks);
      for (let i = 0; i < settled.length; i++) {
        const res = settled[i]!;
        const fallbackKind = requested[i] ?? "remote_mcp";
        if (res.status === "fulfilled") {
          const { kind, labelId, apps, totalUpstream } = res.value;
          collected.push(...apps);
          providersSynced.push(kind);
          const totalActions = apps.reduce((s, a) => s + a.actionCount, 0);
          if (this.mode === "memory") {
            const p = this.mem.providers.get(labelId);
            if (p) {
              p.status = "connected";
              p.lastSyncedAt = new Date().toISOString();
              p.catalogAppCount = totalUpstream;
              p.catalogActionCount = totalActions;
              p.lastError = null;
            }
          } else {
            await pgQuery(
              `UPDATE connect_providers
               SET status = 'connected', last_synced_at = NOW(), catalog_app_count = $3,
                   catalog_action_count = $4, last_error = NULL, updated_at = NOW()
               WHERE id = $1 AND workspace_id = $2`,
              [labelId, DEFAULT_WS, totalUpstream, totalActions],
            );
          }
        } else {
          const msg = redactSecrets(res.reason instanceof Error ? res.reason.message : "Sync failed");
          errors[fallbackKind] = msg;
          const labelId = `prv_${fallbackKind}`;
          if (this.mode !== "memory") {
            await pgQuery(
              `UPDATE connect_providers SET status = 'degraded', last_error = $3, updated_at = NOW()
               WHERE id = $1 AND workspace_id = $2`,
              [labelId, DEFAULT_WS, msg],
            ).catch(() => {});
          }
        }
      }

      await this.upsertCatalogApps(collected);
      return { syncedApps: collected.length, providersSynced, errors };
    };

    this.publicSyncInFlight = run().finally(() => {
      this.publicSyncInFlight = null;
    });
    return this.publicSyncInFlight;
  }

  async syncProviderCatalog(
    kind: "remote_mcp" | "apis_guru" | "nango_oss" | "composio" | "nango",
  ): Promise<{ syncedApps: number; totalUpstream: number }> {
    if (kind === "remote_mcp" || kind === "apis_guru" || kind === "nango_oss") {
      const res = await this.syncPublicRegistries({ sources: [kind] });
      const providers = await this.listProviders();
      const target = providers.find((p) => p.kind === kind);
      return {
        syncedApps: res.syncedApps,
        totalUpstream: target?.catalogAppCount ?? res.syncedApps,
      };
    }

    const secret = await this.getProviderSecret(kind);
    if (!secret) {
      throw new WorkspaceError("VALIDATION", `${kind} API key is not configured`, 400);
    }
    const id = `prv_${kind}`;
    try {
      let apps: ConnectCatalogApp[] = [];
      let totalUpstream = 0;
      if (kind === "composio") {
        const res = await composioFetchCatalog({ apiKey: secret.apiKey, baseUrl: secret.baseUrl }, 1000);
        apps = res.apps;
        totalUpstream = res.totalUpstream;
      } else {
        apps = await nangoFetchIntegrations({ secretKey: secret.apiKey, host: secret.baseUrl });
        totalUpstream = apps.length;
      }

      const totalActions = apps.reduce((sum, a) => sum + a.actionCount, 0);
      await this.upsertCatalogApps(apps);

      if (this.mode === "memory") {
        const p = this.mem.providers.get(id);
        if (p) {
          p.status = "connected";
          p.lastSyncedAt = new Date().toISOString();
          p.catalogAppCount = totalUpstream;
          p.catalogActionCount = totalActions;
          p.lastError = null;
        }
      } else {
        await pgQuery(
          `UPDATE connect_providers
           SET status = 'connected', last_synced_at = NOW(), catalog_app_count = $3,
               catalog_action_count = $4, last_error = NULL, updated_at = NOW()
           WHERE id = $1 AND workspace_id = $2`,
          [id, DEFAULT_WS, totalUpstream, totalActions],
        );
      }
      return { syncedApps: apps.length, totalUpstream };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Catalog sync failed";
      if (this.mode === "memory") {
        const p = this.mem.providers.get(id);
        if (p) {
          p.status = "degraded";
          p.lastError = redactSecrets(msg);
        }
      } else {
        await pgQuery(
          `UPDATE connect_providers SET status = 'degraded', last_error = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`,
          [id, DEFAULT_WS, redactSecrets(msg)],
        );
      }
      throw err;
    }
  }

  private async upsertCatalogApps(apps: ConnectCatalogApp[]): Promise<void> {
    if (apps.length === 0) return;

    // Deduplicate incoming batch by slug first so PG ON CONFLICT never hits the same key twice in one UNNEST statement
    const deduped = new Map<string, ConnectCatalogApp>();
    for (const rawApp of apps) {
      const slug = rawApp.slug.trim().toLowerCase();
      if (!slug) continue;
      const app: ConnectCatalogApp = {
        ...rawApp,
        slug,
        sources: rawApp.sources?.length ? rawApp.sources : [rawApp.providerKind],
        metadata: {
          ...(rawApp.metadata ?? {}),
          openapiSpecUrl: rawApp.openapiSpecUrl ?? (rawApp.metadata?.openapiSpecUrl as string | null) ?? null,
          upstreamSources: rawApp.sources?.length ? rawApp.sources : [rawApp.providerKind],
        },
      };
      const existing = deduped.get(slug);
      deduped.set(slug, existing ? this.mergeAppRecords(existing, app) : app);
    }

    const list = [...deduped.values()];

    if (this.mode === "memory") {
      for (const app of list) {
        const existing = this.mem.catalog.get(app.slug);
        this.mem.catalog.set(app.slug, existing ? this.mergeAppRecords(existing, app) : app);
      }
      return;
    }

    const CHUNK = 300;
    for (let i = 0; i < list.length; i += CHUNK) {
      const chunk = list.slice(i, i + CHUNK);
      const slugs: string[] = [];
      const providerKinds: string[] = [];
      const names: string[] = [];
      const descriptions: string[] = [];
      const categories: string[] = [];
      const categoriesJson: string[] = [];
      const maintenanceClasses: string[] = [];
      const authMethodsJson: string[] = [];
      const managedFlags: boolean[] = [];
      const logoUrls: Array<string | null> = [];
      const docsUrls: Array<string | null> = [];
      const remoteMcpUrls: Array<string | null> = [];
      const apiBaseUrls: Array<string | null> = [];
      const actionCounts: number[] = [];
      const actionsJson: string[] = [];
      const popularityScores: number[] = [];
      const metadataJson: string[] = [];
      const searchTexts: string[] = [];

      for (const app of chunk) {
        slugs.push(app.slug);
        providerKinds.push(app.providerKind);
        names.push(app.name.slice(0, 160));
        descriptions.push((app.description ?? "").slice(0, 1200));
        categories.push(app.category);
        categoriesJson.push(JSON.stringify(app.categories));
        maintenanceClasses.push(app.maintenanceClass);
        authMethodsJson.push(JSON.stringify(app.authMethods));
        managedFlags.push(Boolean(app.managedAuthAvailable));
        logoUrls.push(app.logoUrl ?? null);
        docsUrls.push(app.docsUrl ?? null);
        remoteMcpUrls.push(app.remoteMcpUrl ?? null);
        apiBaseUrls.push(app.apiBaseUrl ?? null);
        actionCounts.push(Math.max(app.actionCount, app.actions.length));
        actionsJson.push(JSON.stringify(app.actions));
        popularityScores.push(
          app.popularityScore ?? (app.providerKind === "native" ? 100 : app.recommended ? 85 : 50),
        );
        metadataJson.push(JSON.stringify(app.metadata ?? {}));
        searchTexts.push(
          `${app.slug} ${app.name} ${app.description ?? ""} ${app.categories.join(" ")} ${app.actions.map((a) => `${a.name} ${a.title}`).join(" ")}`.slice(
            0,
            4000,
          ),
        );
      }

      await pgQuery(
        `INSERT INTO connect_catalog_cache (
           slug, workspace_id, provider_kind, name, description, category, categories,
           maintenance_class, auth_methods, managed_auth_available, logo_url, docs_url,
           remote_mcp_url, api_base_url, action_count, actions_json, popularity_score, metadata, search_text, updated_at
         )
         SELECT
           u.slug, $1, u.provider_kind, u.name, u.description, u.category, u.categories::jsonb,
           u.maintenance_class, u.auth_methods::jsonb, u.managed_auth_available, u.logo_url, u.docs_url,
           u.remote_mcp_url, u.api_base_url, u.action_count, u.actions_json::jsonb, u.popularity_score, u.metadata::jsonb, u.search_text, NOW()
         FROM UNNEST(
           $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
           $8::text[], $9::text[], $10::boolean[], $11::text[], $12::text[],
           $13::text[], $14::text[], $15::integer[], $16::text[], $17::integer[], $18::text[], $19::text[]
         ) AS u(
           slug, provider_kind, name, description, category, categories,
           maintenance_class, auth_methods, managed_auth_available, logo_url, docs_url,
           remote_mcp_url, api_base_url, action_count, actions_json, popularity_score, metadata, search_text
         )
         ON CONFLICT (slug) DO UPDATE SET
           provider_kind = CASE
             WHEN connect_catalog_cache.provider_kind = 'native' THEN 'native'
             ELSE EXCLUDED.provider_kind
           END,
           description = CASE
             WHEN LENGTH(EXCLUDED.description) > LENGTH(COALESCE(connect_catalog_cache.description, '')) THEN EXCLUDED.description
             ELSE connect_catalog_cache.description
           END,
           managed_auth_available = connect_catalog_cache.managed_auth_available OR EXCLUDED.managed_auth_available,
           logo_url = CASE
             WHEN connect_catalog_cache.logo_url LIKE '/brands/%' THEN connect_catalog_cache.logo_url
             WHEN EXCLUDED.logo_url LIKE '/brands/%' THEN EXCLUDED.logo_url
             ELSE COALESCE(connect_catalog_cache.logo_url, EXCLUDED.logo_url)
           END,
           docs_url = COALESCE(connect_catalog_cache.docs_url, EXCLUDED.docs_url),
           remote_mcp_url = COALESCE(connect_catalog_cache.remote_mcp_url, EXCLUDED.remote_mcp_url),
           api_base_url = COALESCE(connect_catalog_cache.api_base_url, EXCLUDED.api_base_url),
           action_count = GREATEST(connect_catalog_cache.action_count, EXCLUDED.action_count),
           actions_json = CASE
             WHEN jsonb_array_length(EXCLUDED.actions_json) > jsonb_array_length(COALESCE(connect_catalog_cache.actions_json, '[]'::jsonb))
               THEN EXCLUDED.actions_json
             ELSE connect_catalog_cache.actions_json
           END,
           popularity_score = GREATEST(connect_catalog_cache.popularity_score, EXCLUDED.popularity_score),
           metadata = COALESCE(connect_catalog_cache.metadata, '{}'::jsonb) || EXCLUDED.metadata,
           search_text = CASE
             WHEN LENGTH(EXCLUDED.search_text) > LENGTH(COALESCE(connect_catalog_cache.search_text, '')) THEN EXCLUDED.search_text
             ELSE connect_catalog_cache.search_text
           END,
           updated_at = NOW()`,
        [
          DEFAULT_WS,
          slugs,
          providerKinds,
          names,
          descriptions,
          categories,
          categoriesJson,
          maintenanceClasses,
          authMethodsJson,
          managedFlags,
          logoUrls,
          docsUrls,
          remoteMcpUrls,
          apiBaseUrls,
          actionCounts,
          actionsJson,
          popularityScores,
          metadataJson,
          searchTexts,
        ],
      );
    }
  }

  // ── Catalog Discovery ─────────────────────────────────────────────────────
  async listCatalog(filters?: {
    query?: string;
    category?: string;
    maintenanceClass?: string;
    providerKind?: string;
    authMethod?: string;
    connectedOnly?: boolean;
    sort?: "recommended" | "actions" | "name";
    limit?: number;
    offset?: number;
  }): Promise<{
    apps: ConnectCatalogApp[];
    total: number;
    counts: {
      totalApps: number;
      totalActions: number;
      managedAuthApps: number;
      categoryCounts: Record<string, number>;
      lastCatalogSyncAt: string | null;
    };
  }> {
    const q = (filters?.query ?? "").trim().toLowerCase();
    const cat = filters?.category && filters.category !== "all" ? filters.category : null;
    const mc = filters?.maintenanceClass && filters.maintenanceClass !== "all" ? filters.maintenanceClass : null;
    const pk = filters?.providerKind && filters.providerKind !== "all" ? filters.providerKind : null;
    const auth = filters?.authMethod && filters.authMethod !== "all" ? filters.authMethod : null;
    const connectedOnly = Boolean(filters?.connectedOnly);
    const sort = filters?.sort ?? "recommended";
    const offset = Math.max(0, filters?.offset ?? 0);
    const limit = Math.min(200, Math.max(1, filters?.limit ?? 48));

    if (this.mode === "memory") {
      const map = new Map<string, ConnectCatalogApp>();
      for (const app of NATIVE_CONNECT_CATALOG) {
        map.set(app.slug, structuredClone(app));
      }
      for (const app of this.mem.catalog.values()) {
        const existing = map.get(app.slug);
        map.set(app.slug, existing ? this.mergeAppRecords(existing, app) : structuredClone(app));
      }
      for (const c of await this.listCustomConnectors()) {
        map.set(c.slug, {
          slug: c.slug,
          name: c.name,
          description: c.description || `Custom ${c.kind} integration (${c.endpointUrl})`,
          category: c.category,
          categories: [c.category, "custom"],
          providerKind: c.kind === "remote_mcp" ? "remote_mcp" : c.kind === "local_mcp" ? "local_mcp" : "custom_http",
          sources: ["custom_http"],
          maintenanceClass: "custom",
          authMethods: [c.authMethod],
          managedAuthAvailable: false,
          apiBaseUrl: c.endpointUrl,
          remoteMcpUrl: c.kind === "remote_mcp" ? c.endpointUrl : null,
          popularityScore: 70,
          actionCount: c.actions.length,
          actions: c.actions,
          updatedAt: c.updatedAt,
        });
      }
      const connectedSlugs = new Set(
        [...this.mem.accounts.values()].filter((a) => a.status !== "revoked" && a.enabled).map((a) => a.appSlug),
      );
      const all = [...map.values()];
      const categoryCounts: Record<string, number> = {};
      for (const app of all) {
        categoryCounts[app.category] = (categoryCounts[app.category] ?? 0) + 1;
      }
      const counts = {
        totalApps: all.length,
        totalActions: all.reduce((s, a) => s + Math.max(a.actionCount, a.actions.length), 0),
        managedAuthApps: all.filter((a) => a.managedAuthAvailable).length,
        categoryCounts,
        lastCatalogSyncAt: new Date().toISOString(),
      };

      const filtered = all.filter((app) => {
        if (cat && app.category !== cat && !app.categories.includes(cat as ConnectCategory)) return false;
        if (mc && app.maintenanceClass !== mc) return false;
        if (pk && app.providerKind !== pk && !(app.sources ?? []).includes(pk as ConnectProviderKind)) return false;
        if (auth && !app.authMethods.includes(auth as ConnectAuthMethod)) return false;
        if (connectedOnly && !connectedSlugs.has(app.slug)) return false;
        if (q) {
          const hay = `${app.slug} ${app.name} ${app.description} ${app.categories.join(" ")} ${app.actions.map((a) => `${a.name} ${a.title}`).join(" ")}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });

      filtered.sort((a, b) => {
        if (sort === "name") return a.name.localeCompare(b.name);
        if (sort === "actions") {
          const diff = Math.max(b.actionCount, b.actions.length) - Math.max(a.actionCount, a.actions.length);
          if (diff !== 0) return diff;
        }
        const popDiff = (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
        if (popDiff !== 0) return popDiff;
        if (Boolean(b.recommended) !== Boolean(a.recommended)) return b.recommended ? 1 : -1;
        return a.name.localeCompare(b.name);
      });

      return { apps: filtered.slice(offset, offset + limit), total: filtered.length, counts };
    }

    await this.ensurePgDefaults();

    // Auto-populate public catalogs once if cache only has native baseline
    const aggCheck = await pgQuery<{ total_apps: string }>(
      `SELECT COUNT(*)::text AS total_apps FROM connect_catalog_cache WHERE workspace_id = $1`,
      [DEFAULT_WS],
    );
    if (Number(aggCheck.rows[0]?.total_apps ?? 0) <= NATIVE_CONNECT_CATALOG.length + 5) {
      await Promise.race([
        this.syncPublicRegistries().catch(() => null),
        new Promise((resolve) => setTimeout(resolve, 9000)),
      ]);
    }

    const customList = await this.listCustomConnectors();
    if (customList.length > 0) {
      const customCatalogApps: ConnectCatalogApp[] = customList.map((c) => ({
        slug: c.slug,
        name: c.name,
        description: c.description || `Custom ${c.kind} integration (${c.endpointUrl})`,
        category: c.category,
        categories: [c.category, "custom"],
        providerKind: c.kind === "remote_mcp" ? "remote_mcp" : c.kind === "local_mcp" ? "local_mcp" : "custom_http",
        sources: ["custom_http"],
        maintenanceClass: "custom",
        authMethods: [c.authMethod],
        managedAuthAvailable: false,
        apiBaseUrl: c.endpointUrl,
        remoteMcpUrl: c.kind === "remote_mcp" ? c.endpointUrl : null,
        popularityScore: 70,
        actionCount: c.actions.length,
        actions: c.actions,
        updatedAt: c.updatedAt,
      }));
      await this.upsertCatalogApps(customCatalogApps);
    }

    const where: string[] = [`workspace_id = $1`];
    const params: unknown[] = [DEFAULT_WS];
    let pIdx = 2;

    if (cat) {
      where.push(`(category = $${pIdx} OR categories ? $${pIdx})`);
      params.push(cat);
      pIdx++;
    }
    if (mc) {
      where.push(`maintenance_class = $${pIdx}`);
      params.push(mc);
      pIdx++;
    }
    if (pk) {
      where.push(`(provider_kind = $${pIdx} OR metadata->'upstreamSources' ? $${pIdx})`);
      params.push(pk);
      pIdx++;
    }
    if (auth) {
      where.push(`auth_methods ? $${pIdx}`);
      params.push(auth);
      pIdx++;
    }
    if (connectedOnly) {
      where.push(
        `EXISTS (SELECT 1 FROM connect_accounts a WHERE a.workspace_id = $1 AND a.app_slug = connect_catalog_cache.slug AND a.status <> 'revoked' AND a.enabled = TRUE)`,
      );
    }
    if (q) {
      where.push(
        `(to_tsvector('simple', search_text) @@ plainto_tsquery('simple', $${pIdx}) OR slug ILIKE $${pIdx + 1} OR name ILIKE $${pIdx + 1} OR search_text ILIKE $${pIdx + 1})`,
      );
      params.push(q, `%${q}%`);
      pIdx += 2;
    }

    const whereSql = where.join(" AND ");
    const orderSql =
      sort === "name"
        ? `name ASC`
        : sort === "actions"
          ? `action_count DESC, popularity_score DESC, name ASC`
          : `popularity_score DESC, action_count DESC, name ASC`;

    const [rowsRes, countRes, globalStatsRes, catStatsRes, syncRes] = await Promise.all([
      pgQuery<Record<string, unknown>>(
        `SELECT * FROM connect_catalog_cache WHERE ${whereSql} ORDER BY ${orderSql} LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
        [...params, limit, offset],
      ),
      pgQuery<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM connect_catalog_cache WHERE ${whereSql}`,
        params,
      ),
      pgQuery<{ total_apps: string; total_actions: string; managed_apps: string }>(
        `SELECT COUNT(*)::text AS total_apps,
                COALESCE(SUM(action_count), 0)::text AS total_actions,
                COUNT(*) FILTER (WHERE managed_auth_available)::text AS managed_apps
         FROM connect_catalog_cache WHERE workspace_id = $1`,
        [DEFAULT_WS],
      ),
      pgQuery<{ category: string; cnt: string }>(
        `SELECT category, COUNT(*)::text AS cnt FROM connect_catalog_cache WHERE workspace_id = $1 GROUP BY category`,
        [DEFAULT_WS],
      ),
      pgQuery<{ last_sync: Date | string | null }>(
        `SELECT MAX(last_synced_at) AS last_sync FROM connect_providers WHERE workspace_id = $1`,
        [DEFAULT_WS],
      ),
    ]);

    const categoryCounts: Record<string, number> = {};
    for (const cr of catStatsRes.rows) {
      categoryCounts[cr.category] = Number(cr.cnt ?? 0);
    }

    const gs = globalStatsRes.rows[0];
    return {
      apps: rowsRes.rows.map((r) => this.mapPgCatalogRow(r)),
      total: Number(countRes.rows[0]?.cnt ?? 0),
      counts: {
        totalApps: Number(gs?.total_apps ?? 0),
        totalActions: Number(gs?.total_actions ?? 0),
        managedAuthApps: Number(gs?.managed_apps ?? 0),
        categoryCounts,
        lastCatalogSyncAt: toIso(syncRes.rows[0]?.last_sync ?? null),
      },
    };
  }

  async getCatalogApp(slug: string): Promise<ConnectCatalogApp | null> {
    const clean = slug.trim().toLowerCase();
    if (!clean) return null;

    if (this.mode === "memory") {
      const custom = (await this.listCustomConnectors()).find((c) => c.slug === clean);
      if (custom) {
        return {
          slug: custom.slug,
          name: custom.name,
          description: custom.description || `Custom ${custom.kind} integration (${custom.endpointUrl})`,
          category: custom.category,
          categories: [custom.category, "custom"],
          providerKind: custom.kind === "remote_mcp" ? "remote_mcp" : custom.kind === "local_mcp" ? "local_mcp" : "custom_http",
          sources: ["custom_http"],
          maintenanceClass: "custom",
          authMethods: [custom.authMethod],
          managedAuthAvailable: false,
          apiBaseUrl: custom.endpointUrl,
          remoteMcpUrl: custom.kind === "remote_mcp" ? custom.endpointUrl : null,
          actionCount: custom.actions.length,
          actions: custom.actions,
          updatedAt: custom.updatedAt,
        };
      }
      return this.mem.catalog.get(clean) ?? NATIVE_CONNECT_CATALOG.find((a) => a.slug === clean) ?? null;
    }

    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM connect_catalog_cache WHERE workspace_id = $1 AND slug = $2 LIMIT 1`,
      [DEFAULT_WS, clean],
    );
    if (res.rows[0]) {
      return this.mapPgCatalogRow(res.rows[0]);
    }
    return NATIVE_CONNECT_CATALOG.find((a) => a.slug === clean) ?? null;
  }

  /**
   * Returns full app details and lazily discovers actions on-demand from OpenAPI specs,
   * Remote MCP endpoints, or Composio when the cached row currently has 0 indexed actions.
   */
  async getCatalogAppDetail(slug: string): Promise<ConnectCatalogApp | null> {
    const app = await this.getCatalogApp(slug);
    if (!app) return null;
    if (app.actions.length > 0) return app;

    let discovered: ConnectActionDefinition[] = [];
    const specUrl =
      app.openapiSpecUrl ??
      (typeof app.metadata?.openapiSpecUrl === "string" ? app.metadata.openapiSpecUrl : null);

    try {
      if (specUrl && specUrl.startsWith("https://")) {
        const res = await safeExternalFetch(specUrl, {
          method: "GET",
          headers: { Accept: "application/json", "User-Agent": "UNRIFT-Connect/2.0" },
          timeoutMs: 8_000,
        });
        if (res.ok) {
          const spec = await res.json().catch(() => null);
          if (spec && typeof spec === "object") {
            discovered = parseOpenApiSpecToActions(app.slug, spec as Record<string, unknown>).actions;
          }
        }
      } else if (app.remoteMcpUrl && app.remoteMcpUrl.startsWith("https://")) {
        discovered = (await remoteMcpDiscoverTools({ endpointUrl: app.remoteMcpUrl, appSlug: app.slug })).tools;
      } else if (app.providerKind === "composio") {
        const secret = await this.getProviderSecret("composio");
        if (secret) {
          discovered = await composioFetchToolkitActions({ apiKey: secret.apiKey, baseUrl: secret.baseUrl }, app.slug, 100);
        }
      }
    } catch {
      // Non-fatal: return metadata even if upstream schema discovery is temporarily unreachable
    }

    if (discovered.length > 0) {
      const updated: ConnectCatalogApp = {
        ...app,
        actions: discovered,
        actionCount: Math.max(app.actionCount, discovered.length),
        updatedAt: new Date().toISOString(),
      };
      await this.upsertCatalogApps([updated]);
      return updated;
    }

    return app;
  }

  // ── Connected Accounts (Multi-Account + AES-256-GCM Custody) ──────────────
  async listAccounts(appSlug?: string): Promise<SafeConnectAccount[]> {
    if (this.mode === "memory") {
      return [...this.mem.accounts.values()]
        .filter((a) => (!appSlug || a.appSlug === appSlug) && a.status !== "revoked")
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map(toSafeAccount);
    }
    await this.ensurePgDefaults();
    const res = appSlug
      ? await pgQuery<Record<string, unknown>>(
          `SELECT * FROM connect_accounts WHERE workspace_id = $1 AND app_slug = $2 ORDER BY is_default DESC, updated_at DESC`,
          [DEFAULT_WS, appSlug],
        )
      : await pgQuery<Record<string, unknown>>(
          `SELECT * FROM connect_accounts WHERE workspace_id = $1 ORDER BY is_default DESC, updated_at DESC`,
          [DEFAULT_WS],
        );
    return res.rows.map((r) => toSafeAccount(mapPgAccount(r)));
  }

  async getAccountInternal(accountId: string): Promise<InternalAccount | null> {
    if (this.mode === "memory") {
      return this.mem.accounts.get(accountId) ?? null;
    }
    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM connect_accounts WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [DEFAULT_WS, accountId],
    );
    return res.rows[0] ? mapPgAccount(res.rows[0]) : null;
  }

  async getAccountSecrets(account: InternalAccount): Promise<ConnectAccountSecretPayload> {
    if (!account.encryptedCredentials) return {};
    return decryptCredentials<ConnectAccountSecretPayload>(
      account.encryptedCredentials,
      `${account.workspaceId}:account:${account.id}:${account.appSlug}`,
    );
  }

  async createOrConnectAccount(input: {
    appSlug: string;
    appName?: string;
    providerKind: ConnectProviderKind;
    label: string;
    accountIdentifier?: string;
    authMethod: ConnectAuthMethod;
    secrets?: ConnectAccountSecretPayload;
    externalConnectionId?: string | null;
    tokenExpiresAt?: string | null;
    scopes?: string[];
    accessMode?: ConnectAccessMode;
    allowedAssistantIds?: string[] | null;
    allowedProjectIds?: string[] | null;
    allowedActions?: string[] | null;
    deniedActions?: string[];
    isDefault?: boolean;
    status?: ConnectAccountStatus;
    metadata?: Record<string, unknown>;
  }): Promise<SafeConnectAccount> {
    const appSlug = input.appSlug.trim().toLowerCase();
    if (!appSlug) throw new WorkspaceError("VALIDATION", "appSlug is required", 400);
    const label = input.label.trim() || `${appSlug} account`;
    const id = makeId("cac");
    const now = new Date().toISOString();
    const existingForApp = await this.listAccounts(appSlug);
    const isDefault = input.isDefault ?? existingForApp.filter((a) => a.status === "connected").length === 0;
    const encryptedCredentials =
      input.secrets && Object.keys(input.secrets).length > 0
        ? encryptCredentials(input.secrets as Record<string, unknown>, `${DEFAULT_WS}:account:${id}:${appSlug}`)
        : null;

    const policy = await this.getPolicy();
    const accessMode: ConnectAccessMode =
      input.accessMode ?? (policy.autoShareWithAssistants ? "all_assistants" : "selected_assistants");

    const record: InternalAccount = {
      id,
      workspaceId: DEFAULT_WS,
      appSlug,
      appName: input.appName?.trim() || appSlug,
      providerKind: input.providerKind,
      label,
      accountIdentifier: input.accountIdentifier?.trim() ?? "",
      isDefault,
      status: input.status ?? "connected",
      authMethod: input.authMethod,
      externalConnectionId: input.externalConnectionId ?? null,
      tokenExpiresAt: input.tokenExpiresAt ?? null,
      scopes: input.scopes ?? [],
      accessMode,
      allowedAssistantIds: input.allowedAssistantIds ?? null,
      allowedProjectIds: input.allowedProjectIds ?? null,
      allowedActions: input.allowedActions ?? null,
      deniedActions: input.deniedActions ?? [],
      enabled: true,
      lastVerifiedAt: input.status === "connected" ? now : null,
      lastUsedAt: null,
      lastError: null,
      requestCount: 0,
      errorCount: 0,
      metadata: input.metadata ?? {},
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
      hasCredentials: Boolean(encryptedCredentials),
      encryptedCredentials,
    };

    if (this.mode === "memory") {
      if (isDefault) {
        for (const a of this.mem.accounts.values()) {
          if (a.appSlug === appSlug) a.isDefault = false;
        }
      }
      this.mem.accounts.set(id, record);
      return toSafeAccount(record);
    }

    await this.ensurePgDefaults();
    await pgTransaction(async (client) => {
      if (isDefault) {
        await client.query(
          `UPDATE connect_accounts SET is_default = FALSE, updated_at = NOW() WHERE workspace_id = $1 AND app_slug = $2`,
          [DEFAULT_WS, appSlug],
        );
      }
      await client.query(
        `INSERT INTO connect_accounts (
           id, workspace_id, app_slug, app_name, provider_kind, label, account_identifier,
           is_default, status, auth_method, encrypted_credentials, external_connection_id,
           token_expires_at, scopes, access_mode, allowed_assistant_ids, allowed_project_ids,
           allowed_actions, denied_actions, enabled, last_verified_at, metadata, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19::jsonb,TRUE,$20,$21::jsonb,NOW(),NOW()
         )`,
        [
          record.id,
          record.workspaceId,
          record.appSlug,
          record.appName,
          record.providerKind,
          record.label,
          record.accountIdentifier,
          record.isDefault,
          record.status,
          record.authMethod,
          record.encryptedCredentials,
          record.externalConnectionId,
          record.tokenExpiresAt,
          JSON.stringify(record.scopes),
          record.accessMode,
          record.allowedAssistantIds ? JSON.stringify(record.allowedAssistantIds) : null,
          record.allowedProjectIds ? JSON.stringify(record.allowedProjectIds) : null,
          record.allowedActions ? JSON.stringify(record.allowedActions) : null,
          JSON.stringify(record.deniedActions),
          record.lastVerifiedAt,
          JSON.stringify(record.metadata),
        ],
      );
    });
    return toSafeAccount(record);
  }

  async updateAccount(
    accountId: string,
    patch: {
      label?: string;
      accountIdentifier?: string;
      isDefault?: boolean;
      status?: ConnectAccountStatus;
      enabled?: boolean;
      accessMode?: ConnectAccessMode;
      allowedAssistantIds?: string[] | null;
      allowedProjectIds?: string[] | null;
      allowedActions?: string[] | null;
      deniedActions?: string[];
      lastVerifiedAt?: string | null;
      lastError?: string | null;
      secrets?: ConnectAccountSecretPayload;
      tokenExpiresAt?: string | null;
    },
  ): Promise<SafeConnectAccount> {
    const acct = await this.getAccountInternal(accountId);
    if (!acct) throw new WorkspaceError("NOT_FOUND", `Connected account not found: ${accountId}`, 404);

    const nextEncrypted = patch.secrets
      ? encryptCredentials(patch.secrets as Record<string, unknown>, `${acct.workspaceId}:account:${acct.id}:${acct.appSlug}`)
      : acct.encryptedCredentials;

    const updated: InternalAccount = {
      ...acct,
      label: patch.label !== undefined ? patch.label.trim() || acct.label : acct.label,
      accountIdentifier: patch.accountIdentifier !== undefined ? patch.accountIdentifier.trim() : acct.accountIdentifier,
      isDefault: patch.isDefault !== undefined ? patch.isDefault : acct.isDefault,
      status: patch.status !== undefined ? patch.status : acct.status,
      enabled: patch.enabled !== undefined ? patch.enabled : acct.enabled,
      accessMode: patch.accessMode !== undefined ? patch.accessMode : acct.accessMode,
      allowedAssistantIds: patch.allowedAssistantIds !== undefined ? patch.allowedAssistantIds : acct.allowedAssistantIds,
      allowedProjectIds: patch.allowedProjectIds !== undefined ? patch.allowedProjectIds : acct.allowedProjectIds,
      allowedActions: patch.allowedActions !== undefined ? patch.allowedActions : acct.allowedActions,
      deniedActions: patch.deniedActions !== undefined ? patch.deniedActions : acct.deniedActions,
      lastVerifiedAt: patch.lastVerifiedAt !== undefined ? patch.lastVerifiedAt : acct.lastVerifiedAt,
      lastError: patch.lastError !== undefined ? patch.lastError : acct.lastError,
      tokenExpiresAt: patch.tokenExpiresAt !== undefined ? patch.tokenExpiresAt : acct.tokenExpiresAt,
      encryptedCredentials: nextEncrypted,
      hasCredentials: Boolean(nextEncrypted),
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === "memory") {
      if (patch.isDefault === true) {
        for (const a of this.mem.accounts.values()) {
          if (a.appSlug === acct.appSlug) a.isDefault = false;
        }
      }
      this.mem.accounts.set(accountId, updated);
      return toSafeAccount(updated);
    }

    await pgTransaction(async (client) => {
      if (patch.isDefault === true) {
        await client.query(
          `UPDATE connect_accounts SET is_default = FALSE, updated_at = NOW() WHERE workspace_id = $1 AND app_slug = $2`,
          [DEFAULT_WS, acct.appSlug],
        );
      }
      await client.query(
        `UPDATE connect_accounts
         SET label = $3, account_identifier = $4, is_default = $5, status = $6, enabled = $7,
             access_mode = $8, allowed_assistant_ids = $9::jsonb, allowed_project_ids = $10::jsonb,
             allowed_actions = $11::jsonb, denied_actions = $12::jsonb, last_verified_at = $13,
             last_error = $14, encrypted_credentials = $15, token_expires_at = $16, updated_at = NOW()
         WHERE workspace_id = $1 AND id = $2`,
        [
          DEFAULT_WS,
          accountId,
          updated.label,
          updated.accountIdentifier,
          updated.isDefault,
          updated.status,
          updated.enabled,
          updated.accessMode,
          updated.allowedAssistantIds ? JSON.stringify(updated.allowedAssistantIds) : null,
          updated.allowedProjectIds ? JSON.stringify(updated.allowedProjectIds) : null,
          updated.allowedActions ? JSON.stringify(updated.allowedActions) : null,
          JSON.stringify(updated.deniedActions),
          updated.lastVerifiedAt,
          updated.lastError,
          updated.encryptedCredentials,
          updated.tokenExpiresAt,
        ],
      );
    });
    return toSafeAccount(updated);
  }

  async revokeAccount(accountId: string): Promise<SafeConnectAccount> {
    const acct = await this.getAccountInternal(accountId);
    if (!acct) throw new WorkspaceError("NOT_FOUND", `Connected account not found: ${accountId}`, 404);
    const now = new Date().toISOString();
    if (this.mode === "memory") {
      acct.status = "revoked";
      acct.enabled = false;
      acct.encryptedCredentials = null;
      acct.hasCredentials = false;
      acct.revokedAt = now;
      acct.updatedAt = now;
      return toSafeAccount(acct);
    }
    const res = await pgQuery<Record<string, unknown>>(
      `UPDATE connect_accounts
       SET status = 'revoked', enabled = FALSE, encrypted_credentials = NULL, revoked_at = NOW(), updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2
       RETURNING *`,
      [DEFAULT_WS, accountId],
    );
    return toSafeAccount(mapPgAccount(res.rows[0]!));
  }

  async deleteAccount(accountId: string): Promise<void> {
    if (this.mode === "memory") {
      this.mem.accounts.delete(accountId);
      for (const [k, b] of this.mem.bindings.entries()) {
        if (b.accountId === accountId) this.mem.bindings.delete(k);
      }
      return;
    }
    await pgQuery(`DELETE FROM connect_accounts WHERE workspace_id = $1 AND id = $2`, [DEFAULT_WS, accountId]);
  }

  async recordAccountUsage(accountId: string, ok: boolean, error?: string | null): Promise<void> {
    const now = new Date().toISOString();
    if (this.mode === "memory") {
      const a = this.mem.accounts.get(accountId);
      if (a) {
        a.lastUsedAt = now;
        a.requestCount += 1;
        if (!ok) {
          a.errorCount += 1;
          a.lastError = error ? redactSecrets(error) : a.lastError;
        } else {
          a.lastError = null;
          if (a.enabled && !["revoked", "disabled", "expired"].includes(a.status)) {
            a.status = "connected";
            a.lastVerifiedAt = now;
          }
        }
        a.updatedAt = now;
      }
      return;
    }
    await pgQuery(
      `UPDATE connect_accounts
       SET last_used_at = NOW(),
           request_count = request_count + 1,
           error_count = error_count + $3,
           last_error = CASE WHEN $3 = 1 THEN $4 ELSE NULL END,
           status = CASE WHEN $3 = 0 AND enabled AND status NOT IN ('revoked','disabled','expired') THEN 'connected' ELSE status END,
           last_verified_at = CASE WHEN $3 = 0 AND enabled AND status NOT IN ('revoked','disabled','expired') THEN NOW() ELSE last_verified_at END,
           updated_at = NOW()
       WHERE workspace_id = $1 AND id = $2`,
      [DEFAULT_WS, accountId, ok ? 0 : 1, error ? redactSecrets(error).slice(0, 500) : null],
    );
  }

  // ── Custom Integration Builder ────────────────────────────────────────────
  async listCustomConnectors(): Promise<ConnectCustomConnector[]> {
    if (this.mode === "memory") {
      return [...this.mem.customConnectors.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM connect_custom_connectors WHERE workspace_id = $1 ORDER BY updated_at DESC`,
      [DEFAULT_WS],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description ?? ""),
      kind: r.kind as ConnectCustomConnector["kind"],
      category: r.category as ConnectCategory,
      endpointUrl: String(r.endpoint_url),
      authMethod: r.auth_method as ConnectAuthMethod,
      version: String(r.version ?? "1.0.0"),
      actions: Array.isArray(r.actions_json) ? (r.actions_json as ConnectActionDefinition[]) : [],
      openapiSpecSummary: (r.openapi_spec_summary as Record<string, unknown> | null) ?? null,
      enabled: Boolean(r.enabled),
      lastTestedAt: toIso(r.last_tested_at as Date | string | null),
      lastTestOk: typeof r.last_test_ok === "boolean" ? r.last_test_ok : null,
      lastError: (r.last_error as string | null) ?? null,
      createdAt: toIso(r.created_at as Date | string) ?? new Date().toISOString(),
      updatedAt: toIso(r.updated_at as Date | string) ?? new Date().toISOString(),
    }));
  }

  async createCustomConnector(input: {
    name: string;
    slug?: string;
    description?: string;
    kind: ConnectCustomConnector["kind"];
    category?: ConnectCategory;
    endpointUrl: string;
    authMethod?: ConnectAuthMethod;
    version?: string;
    actions?: ConnectActionDefinition[];
    openapiSpec?: Record<string, unknown>;
    bearerToken?: string;
    allowLocalhostForTests?: boolean;
  }): Promise<ConnectCustomConnector> {
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Connector name is required", 400);
    const slug = slugify(input.slug?.trim() || name);

    if (input.kind !== "local_mcp") {
      assertSafeExternalUrl(input.endpointUrl, { allowLocalhostForTests: input.allowLocalhostForTests });
    }

    let actions: ConnectActionDefinition[] = input.actions ?? [];
    let openapiSummary: Record<string, unknown> | null = null;
    let endpointUrl = input.endpointUrl.trim();
    let lastTestedAt: string | null = null;
    let lastTestOk: boolean | null = null;
    let lastError: string | null = null;

    if (input.kind === "openapi" && input.openapiSpec) {
      const parsed = parseOpenApiSpecToActions(slug, input.openapiSpec);
      actions = parsed.actions;
      if (parsed.baseUrl) {
        assertSafeExternalUrl(parsed.baseUrl, { allowLocalhostForTests: input.allowLocalhostForTests });
        endpointUrl = parsed.baseUrl;
      }
      openapiSummary = { title: parsed.title, version: parsed.version, actionCount: parsed.actions.length };
    } else if (input.kind === "remote_mcp" && actions.length === 0) {
      try {
        const discovered = await remoteMcpDiscoverTools({
          endpointUrl,
          appSlug: slug,
          bearerToken: input.bearerToken,
          allowLocalhostForTests: input.allowLocalhostForTests,
        });
        actions = discovered.tools;
        lastTestedAt = new Date().toISOString();
        lastTestOk = true;
      } catch (err) {
        lastTestedAt = new Date().toISOString();
        lastTestOk = false;
        lastError = err instanceof Error ? err.message : "Remote MCP discovery failed";
      }
    }

    const id = makeId("ccn");
    const now = new Date().toISOString();
    const record: ConnectCustomConnector = {
      id,
      workspaceId: DEFAULT_WS,
      slug,
      name,
      description: input.description?.trim() ?? "",
      kind: input.kind,
      category: input.category ?? "custom",
      endpointUrl,
      authMethod: input.authMethod ?? "bearer",
      version: input.version?.trim() || "1.0.0",
      actions,
      openapiSpecSummary: openapiSummary,
      enabled: true,
      lastTestedAt,
      lastTestOk,
      lastError,
      createdAt: now,
      updatedAt: now,
    };

    if (this.mode === "memory") {
      this.mem.customConnectors.set(id, record);
      return structuredClone(record);
    }

    await this.ensurePgDefaults();
    await pgQuery(
      `INSERT INTO connect_custom_connectors (
         id, workspace_id, slug, name, description, kind, category, endpoint_url,
         auth_method, version, actions_json, openapi_spec_summary, enabled,
         last_tested_at, last_test_ok, last_error, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,TRUE,$13,$14,$15,NOW(),NOW())
       ON CONFLICT (workspace_id, slug) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         endpoint_url = EXCLUDED.endpoint_url,
         auth_method = EXCLUDED.auth_method,
         version = EXCLUDED.version,
         actions_json = EXCLUDED.actions_json,
         openapi_spec_summary = EXCLUDED.openapi_spec_summary,
         last_tested_at = EXCLUDED.last_tested_at,
         last_test_ok = EXCLUDED.last_test_ok,
         last_error = EXCLUDED.last_error,
         updated_at = NOW()`,
      [
        record.id,
        record.workspaceId,
        record.slug,
        record.name,
        record.description,
        record.kind,
        record.category,
        record.endpointUrl,
        record.authMethod,
        record.version,
        JSON.stringify(record.actions),
        record.openapiSpecSummary ? JSON.stringify(record.openapiSpecSummary) : null,
        record.lastTestedAt,
        record.lastTestOk,
        record.lastError,
      ],
    );
    return record;
  }

  async deleteCustomConnector(id: string): Promise<void> {
    if (this.mode === "memory") {
      this.mem.customConnectors.delete(id);
      return;
    }
    await pgQuery(`DELETE FROM connect_custom_connectors WHERE workspace_id = $1 AND id = $2`, [DEFAULT_WS, id]);
  }

  // ── Project Bindings ──────────────────────────────────────────────────────
  async listProjectBindings(projectId?: string): Promise<ConnectProjectBinding[]> {
    if (this.mode === "memory") {
      return [...this.mem.bindings.values()].filter((b) => !projectId || b.projectId === projectId);
    }
    await this.ensurePgDefaults();
    const res = projectId
      ? await pgQuery<Record<string, unknown>>(
          `SELECT * FROM connect_project_bindings WHERE workspace_id = $1 AND project_id = $2 ORDER BY created_at DESC`,
          [DEFAULT_WS, projectId],
        )
      : await pgQuery<Record<string, unknown>>(
          `SELECT * FROM connect_project_bindings WHERE workspace_id = $1 ORDER BY created_at DESC`,
          [DEFAULT_WS],
        );
    return res.rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      projectId: String(r.project_id),
      accountId: String(r.account_id),
      appSlug: String(r.app_slug),
      resourceType: String(r.resource_type),
      resourceId: String(r.resource_id),
      resourceLabel: String(r.resource_label),
      resourceUrl: (r.resource_url as string | null) ?? null,
      createdAt: toIso(r.created_at as Date | string) ?? new Date().toISOString(),
      updatedAt: toIso(r.updated_at as Date | string) ?? new Date().toISOString(),
    }));
  }

  async createProjectBinding(input: {
    projectId: string;
    accountId: string;
    resourceType?: string;
    resourceId?: string;
    resourceLabel?: string;
    resourceUrl?: string | null;
  }): Promise<ConnectProjectBinding> {
    const acct = await this.getAccountInternal(input.accountId);
    if (!acct) throw new WorkspaceError("NOT_FOUND", `Connected account not found: ${input.accountId}`, 404);
    const id = makeId("cpb");
    const now = new Date().toISOString();
    const record: ConnectProjectBinding = {
      id,
      workspaceId: DEFAULT_WS,
      projectId: input.projectId,
      accountId: acct.id,
      appSlug: acct.appSlug,
      resourceType: input.resourceType?.trim() || "workspace",
      resourceId: input.resourceId?.trim() || "",
      resourceLabel: input.resourceLabel?.trim() || `${acct.appName} (${acct.label})`,
      resourceUrl: input.resourceUrl ?? null,
      createdAt: now,
      updatedAt: now,
    };
    if (this.mode === "memory") {
      this.mem.bindings.set(id, record);
      return structuredClone(record);
    }
    await pgQuery(
      `INSERT INTO connect_project_bindings (
         id, workspace_id, project_id, account_id, app_slug, resource_type, resource_id, resource_label, resource_url, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())`,
      [
        record.id,
        record.workspaceId,
        record.projectId,
        record.accountId,
        record.appSlug,
        record.resourceType,
        record.resourceId,
        record.resourceLabel,
        record.resourceUrl,
      ],
    );
    return record;
  }

  async deleteProjectBinding(id: string): Promise<void> {
    if (this.mode === "memory") {
      this.mem.bindings.delete(id);
      return;
    }
    await pgQuery(`DELETE FROM connect_project_bindings WHERE workspace_id = $1 AND id = $2`, [DEFAULT_WS, id]);
  }

  // ── Executions & Idempotency ──────────────────────────────────────────────
  async findIdempotentExecution(key: string): Promise<{ executionId: string; data: unknown } | null> {
    if (!key) return null;
    if (this.mode === "memory") {
      return this.mem.cachedExecByKey.get(key) ?? null;
    }
    const res = await pgQuery<{ id: string; cached_response: unknown }>(
      `SELECT id, cached_response FROM connect_executions WHERE workspace_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [DEFAULT_WS, key],
    );
    const row = res.rows[0];
    return row ? { executionId: row.id, data: row.cached_response } : null;
  }

  async countRecentExecutions(windowMinutes = 1): Promise<number> {
    if (this.mode === "memory") {
      const cutoff = Date.now() - windowMinutes * 60_000;
      return this.mem.executions.filter((e) => Date.parse(e.createdAt) >= cutoff).length;
    }
    const res = await pgQuery<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM connect_executions WHERE workspace_id = $1 AND created_at >= NOW() - ($2 || ' minutes')::interval`,
      [DEFAULT_WS, String(windowMinutes)],
    );
    return res.rows[0]?.c ?? 0;
  }

  async recordExecution(input: {
    idempotencyKey?: string | null;
    assistantId: string;
    assistantName: string;
    projectId?: string | null;
    accountId?: string | null;
    appSlug: string;
    actionName: string;
    providerKind: ConnectProviderKind;
    status: ConnectExecutionRecord["status"];
    unriftOverheadMs: number;
    externalLatencyMs: number;
    errorCode?: string | null;
    summary: string;
    cachedResponse?: unknown;
  }): Promise<ConnectExecutionRecord> {
    const id = makeId("cex");
    const now = new Date().toISOString();
    const record: ConnectExecutionRecord = {
      id,
      workspaceId: DEFAULT_WS,
      idempotencyKey: input.idempotencyKey ?? null,
      assistantId: input.assistantId,
      assistantName: input.assistantName,
      projectId: input.projectId ?? null,
      accountId: input.accountId ?? null,
      appSlug: input.appSlug,
      actionName: input.actionName,
      providerKind: input.providerKind,
      status: input.status,
      unriftOverheadMs: input.unriftOverheadMs,
      externalLatencyMs: input.externalLatencyMs,
      errorCode: input.errorCode ?? null,
      summary: redactSecrets(input.summary).slice(0, 600),
      createdAt: now,
    };

    if (this.mode === "memory") {
      this.mem.executions.unshift(record);
      if (this.mem.executions.length > 500) this.mem.executions.length = 500;
      if (record.idempotencyKey && input.status === "ok") {
        this.mem.cachedExecByKey.set(record.idempotencyKey, { executionId: id, data: input.cachedResponse });
      }
      return record;
    }

    await pgQuery(
      `INSERT INTO connect_executions (
         id, workspace_id, idempotency_key, assistant_id, assistant_name, project_id, account_id,
         app_slug, action_name, provider_kind, status, unrift_overhead_ms, external_latency_ms,
         error_code, summary, cached_response, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,NOW())
       ON CONFLICT (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [
        record.id,
        record.workspaceId,
        record.idempotencyKey,
        record.assistantId,
        record.assistantName,
        record.projectId,
        record.accountId,
        record.appSlug,
        record.actionName,
        record.providerKind,
        record.status,
        record.unriftOverheadMs,
        record.externalLatencyMs,
        record.errorCode,
        record.summary,
        input.cachedResponse !== undefined ? JSON.stringify(input.cachedResponse) : null,
      ],
    );
    return record;
  }

  async listExecutions(limit = 50): Promise<ConnectExecutionRecord[]> {
    const safeLimit = Math.min(200, Math.max(1, limit));
    if (this.mode === "memory") {
      return this.mem.executions.slice(0, safeLimit);
    }
    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT id, workspace_id, idempotency_key, assistant_id, assistant_name, project_id, account_id,
              app_slug, action_name, provider_kind, status, unrift_overhead_ms, external_latency_ms,
              error_code, summary, created_at
       FROM connect_executions
       WHERE workspace_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [DEFAULT_WS, safeLimit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      idempotencyKey: (r.idempotency_key as string | null) ?? null,
      assistantId: String(r.assistant_id),
      assistantName: String(r.assistant_name),
      projectId: (r.project_id as string | null) ?? null,
      accountId: (r.account_id as string | null) ?? null,
      appSlug: String(r.app_slug),
      actionName: String(r.action_name),
      providerKind: r.provider_kind as ConnectProviderKind,
      status: r.status as ConnectExecutionRecord["status"],
      unriftOverheadMs: Number(r.unrift_overhead_ms ?? 0),
      externalLatencyMs: Number(r.external_latency_ms ?? 0),
      errorCode: (r.error_code as string | null) ?? null,
      summary: String(r.summary ?? ""),
      createdAt: toIso(r.created_at as Date | string) ?? new Date().toISOString(),
    }));
  }

  // ── Incoming Webhooks (Signature Verification + Deduplication) ────────────
  async ingestWebhook(input: {
    connectorSlug: string;
    deliveryId: string;
    eventType: string;
    rawBody: string;
    signatureHeader?: string | null;
    webhookSecret?: string | null;
    payloadSummary: Record<string, unknown>;
  }): Promise<{ deduplicated: boolean; event: ConnectWebhookEventRecord }> {
    let verified = false;
    if (input.webhookSecret && input.signatureHeader) {
      const expected = createHmac("sha256", input.webhookSecret).update(input.rawBody).digest("hex");
      const provided = input.signatureHeader.replace(/^sha256=/i, "").trim();
      const a = Buffer.from(expected, "utf8");
      const b = Buffer.from(provided, "utf8");
      verified = a.length === b.length && timingSafeEqual(a, b);
      if (!verified) {
        throw new WorkspaceError("UNAUTHORIZED", "Webhook HMAC-SHA256 signature verification failed", 401);
      }
    }

    const deliveryId = input.deliveryId.trim() || sha256Hex(input.rawBody).slice(0, 24);
    const id = makeId("cwh");
    const now = new Date().toISOString();
    const record: ConnectWebhookEventRecord = {
      id,
      workspaceId: DEFAULT_WS,
      connectorSlug: slugify(input.connectorSlug),
      deliveryId,
      eventType: input.eventType.trim() || "event",
      verified,
      status: "processed",
      retryCount: 0,
      payloadSummary: input.payloadSummary,
      error: null,
      processedAt: now,
      createdAt: now,
    };

    if (this.mode === "memory") {
      const existing = this.mem.webhooks.find(
        (w) => w.connectorSlug === record.connectorSlug && w.deliveryId === record.deliveryId,
      );
      if (existing) return { deduplicated: true, event: existing };
      this.mem.webhooks.unshift(record);
      return { deduplicated: false, event: record };
    }

    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `INSERT INTO connect_webhook_events (
         id, workspace_id, connector_slug, delivery_id, event_type, verified, status, payload_summary, processed_at, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,'processed',$7::jsonb,NOW(),NOW())
       ON CONFLICT (workspace_id, connector_slug, delivery_id) DO NOTHING
       RETURNING *`,
      [record.id, record.workspaceId, record.connectorSlug, record.deliveryId, record.eventType, record.verified, JSON.stringify(record.payloadSummary)],
    );
    if (res.rows.length === 0) {
      return { deduplicated: true, event: record };
    }
    return { deduplicated: false, event: record };
  }

  async listWebhooks(limit = 50): Promise<ConnectWebhookEventRecord[]> {
    const safeLimit = Math.min(200, Math.max(1, limit));
    if (this.mode === "memory") return this.mem.webhooks.slice(0, safeLimit);
    await this.ensurePgDefaults();
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM connect_webhook_events WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [DEFAULT_WS, safeLimit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      connectorSlug: String(r.connector_slug),
      deliveryId: String(r.delivery_id),
      eventType: String(r.event_type),
      verified: Boolean(r.verified),
      status: r.status as ConnectWebhookEventRecord["status"],
      retryCount: Number(r.retry_count ?? 0),
      payloadSummary: (r.payload_summary && typeof r.payload_summary === "object" ? r.payload_summary : {}) as Record<string, unknown>,
      error: (r.error as string | null) ?? null,
      processedAt: toIso(r.processed_at as Date | string | null),
      createdAt: toIso(r.created_at as Date | string) ?? new Date().toISOString(),
    }));
  }

  // ── OAuth State (Single-Use Anti-CSRF / Anti-Fixation) ────────────────────
  async createOAuthState(input: {
    appSlug: string;
    providerKind: ConnectProviderKind;
    label: string;
    redirectUri: string;
    codeVerifier?: string;
  }): Promise<string> {
    const raw = `ucs_${randomBytes(24).toString("base64url")}`;
    const stateHash = sha256Hex(raw);
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    if (this.mode === "memory") {
      this.mem.oauthStates.set(stateHash, {
        appSlug: input.appSlug,
        providerKind: input.providerKind,
        label: input.label,
        redirectUri: input.redirectUri,
        codeVerifier: input.codeVerifier,
        expiresAt: expiresAt.getTime(),
        used: false,
      });
      return raw;
    }
    await pgQuery(
      `INSERT INTO connect_oauth_states (state_hash, workspace_id, app_slug, provider_kind, label, code_verifier, redirect_uri, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [stateHash, DEFAULT_WS, input.appSlug, input.providerKind, input.label, input.codeVerifier ?? null, input.redirectUri, expiresAt.toISOString()],
    );
    return raw;
  }

  async consumeOAuthState(rawState: string): Promise<{ appSlug: string; providerKind: ConnectProviderKind; label: string; redirectUri: string; codeVerifier?: string }> {
    const stateHash = sha256Hex(rawState);
    if (this.mode === "memory") {
      const s = this.mem.oauthStates.get(stateHash);
      if (!s || s.used || s.expiresAt <= Date.now()) {
        throw new WorkspaceError("UNAUTHORIZED", "OAuth state is invalid, expired, or already used", 401);
      }
      s.used = true;
      return s;
    }
    return pgTransaction(async (client) => {
      const res = await client.query<Record<string, unknown>>(
        `SELECT * FROM connect_oauth_states WHERE state_hash = $1 FOR UPDATE`,
        [stateHash],
      );
      const r = res.rows[0];
      if (!r || Boolean(r.used) || new Date(String(r.expires_at)).getTime() <= Date.now()) {
        throw new WorkspaceError("UNAUTHORIZED", "OAuth state is invalid, expired, or already used", 401);
      }
      await client.query(`UPDATE connect_oauth_states SET used = TRUE WHERE state_hash = $1`, [stateHash]);
      return {
        appSlug: String(r.app_slug),
        providerKind: r.provider_kind as ConnectProviderKind,
        label: String(r.label ?? ""),
        redirectUri: String(r.redirect_uri),
        codeVerifier: (r.code_verifier as string | null) ?? undefined,
      };
    });
  }
}

const g = globalThis as typeof globalThis & { __unriftConnectStore?: ConnectStore };

export function getConnectStore(): ConnectStore {
  if (!g.__unriftConnectStore) {
    g.__unriftConnectStore = new ConnectStore();
  }
  return g.__unriftConnectStore;
}

export function resetConnectStoreForTests(forceMemory = true): ConnectStore {
  g.__unriftConnectStore = new ConnectStore(forceMemory);
  return g.__unriftConnectStore;
}
