import { composioExecuteTool, composioFetchToolkitActions } from "@/lib/connect/providers/composio";
import { executeHttpAction, refreshOAuth2Token } from "@/lib/connect/providers/custom-http";
import { nangoProxyRequest } from "@/lib/connect/providers/nango";
import { remoteMcpDiscoverTools, remoteMcpExecuteTool } from "@/lib/connect/providers/remote-mcp";
import type { ConnectStore } from "@/lib/connect/store";
import type {
  ConnectActionDefinition,
  ConnectExecutionResult,
  SafeConnectAccount,
} from "@/lib/connect/types";
import { getConnectionsStore } from "@/lib/connections/store";
import { assertScope, redactSecrets } from "@/lib/workspace/security";
import type { Principal } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

/**
 * Computes whether a principal is allowed to see/use a connected account under the
 * intersection of: workspace policy ∩ account policy ∩ assistant scopes ∩ project access.
 */
export function isAccountAuthorizedForPrincipal(
  account: SafeConnectAccount,
  principal: Principal,
  options: { autoShareWithAssistants: boolean; projectId?: string | null; action?: ConnectActionDefinition },
): { allowed: boolean; reason?: string } {
  if (account.status === "revoked" || account.status === "disabled" || !account.enabled) {
    return { allowed: false, reason: `Account ${account.label} is ${account.status}` };
  }
  if (account.status === "expired") {
    return { allowed: false, reason: `Account ${account.label} authorization expired — reauthorization required` };
  }
  if (account.accessMode === "disabled") {
    return { allowed: false, reason: `Account ${account.label} is temporarily disabled for AI access` };
  }

  // Owner always has full visibility unless account itself is disabled/revoked
  if (principal.role !== "owner") {
    // 1. Assistant connection scope check
    const requiredScope =
      options.action && options.action.access !== "read" ? "integrations:execute" : "integrations:read";
    if (!principal.scopes.includes("*") && !principal.scopes.includes(requiredScope) && !principal.scopes.includes("integrations:execute")) {
      return { allowed: false, reason: `Assistant lacks required scope: ${requiredScope}` };
    }

    // 2. Account-level assistant allowlist / workspace auto-share policy
    if (account.accessMode === "selected_assistants") {
      if (!account.allowedAssistantIds || !account.allowedAssistantIds.includes(principal.id)) {
        return { allowed: false, reason: `Assistant ${principal.name} is not in allowed assistants for ${account.label}` };
      }
    } else if (!options.autoShareWithAssistants && account.accessMode !== "all_assistants") {
      if (!account.allowedAssistantIds?.includes(principal.id)) {
        return { allowed: false, reason: "Workspace auto-share is disabled and assistant is not explicitly permitted" };
      }
    }

    // 3. Project restriction intersection
    if (account.allowedProjectIds && account.allowedProjectIds.length > 0) {
      if (!options.projectId || !account.allowedProjectIds.includes(options.projectId)) {
        return { allowed: false, reason: `Account ${account.label} is restricted to specific projects` };
      }
    }
    if (options.projectId && principal.allowedProjectIds !== null && !principal.allowedProjectIds.includes(options.projectId)) {
      return { allowed: false, reason: `Assistant does not have access to project ${options.projectId}` };
    }

    // 4. Read-only / action allowlist / denylist
    if (options.action) {
      if (account.accessMode === "read_only" && options.action.access !== "read") {
        return { allowed: false, reason: `Account ${account.label} is configured for read-only AI access` };
      }
      if (account.deniedActions.includes(options.action.id) || account.deniedActions.includes(options.action.name)) {
        return { allowed: false, reason: `Action ${options.action.id} is explicitly denied on ${account.label}` };
      }
      if (
        account.allowedActions &&
        account.allowedActions.length > 0 &&
        !account.allowedActions.includes(options.action.id) &&
        !account.allowedActions.includes(options.action.name)
      ) {
        return { allowed: false, reason: `Action ${options.action.id} is not in the custom allowlist for ${account.label}` };
      }
    }
  }

  return { allowed: true };
}

/**
 * Discovers connected tools dynamically on demand — never dumps thousands of full schemas at once.
 */
export async function connectDiscoverTools(
  store: ConnectStore,
  principal: Principal,
  filters: {
    query?: string;
    appSlug?: string;
    category?: string;
    access?: "read" | "write" | "destructive";
    projectId?: string;
    includeSchemas?: boolean;
    limit?: number;
  } = {},
) {
  assertScope(principal, "integrations:read");
  const policy = await store.getPolicy();
  const allAccounts = await store.listAccounts(filters.appSlug);
  const authorizedAccounts = allAccounts.filter(
    (acct) => isAccountAuthorizedForPrincipal(acct, principal, { autoShareWithAssistants: policy.autoShareWithAssistants, projectId: filters.projectId }).allowed,
  );

  const connectedSlugs = new Set(authorizedAccounts.map((a) => a.appSlug));
  const { apps } = await store.listCatalog({
    category: filters.category,
    limit: 200,
  });

  const q = (filters.query ?? "").trim().toLowerCase();
  const tools: Array<{
    id: string;
    appSlug: string;
    appName: string;
    name: string;
    title: string;
    description: string;
    access: "read" | "write" | "destructive";
    connectedAccountCount: number;
    accounts: Array<{ id: string; label: string; isDefault: boolean }>;
    inputSchema?: Record<string, unknown>;
  }> = [];

  for (const app of apps) {
    if (filters.appSlug && app.slug !== filters.appSlug) continue;
    if (!connectedSlugs.has(app.slug)) continue;

    let appActions = app.actions;
    // Dynamically fetch Composio toolkit actions on demand if connected via Composio
    if (appActions.length === 0 && app.providerKind === "composio") {
      const cfg = await store.getProviderSecret("composio");
      if (cfg) {
        appActions = await composioFetchToolkitActions(cfg, app.slug, 30).catch(() => []);
      }
    }

    const acctsForApp = authorizedAccounts.filter((a) => a.appSlug === app.slug);
    for (const act of appActions) {
      if (filters.access && act.access !== filters.access) continue;
      if (q) {
        const hay = `${app.slug} ${app.name} ${act.id} ${act.name} ${act.title} ${act.description}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      tools.push({
        id: act.id,
        appSlug: app.slug,
        appName: app.name,
        name: act.name,
        title: act.title,
        description: act.description,
        access: act.access,
        connectedAccountCount: acctsForApp.length,
        accounts: acctsForApp.map((a) => ({ id: a.id, label: a.label, isDefault: a.isDefault })),
        ...(filters.includeSchemas ? { inputSchema: act.inputSchema } : {}),
      });
    }
  }

  const limit = Math.min(100, Math.max(1, filters.limit ?? 30));
  return {
    connectedApps: authorizedAccounts.length,
    totalMatchingTools: tools.length,
    tools: tools.slice(0, limit),
  };
}

/**
 * Fetches the exact input schema for a single namespaced action (`<appSlug>.<actionName>`).
 */
export async function connectGetToolSchema(
  store: ConnectStore,
  principal: Principal,
  actionId: string,
): Promise<{ action: ConnectActionDefinition; accounts: Array<{ id: string; label: string; isDefault: boolean; status: string }> }> {
  assertScope(principal, "integrations:read");
  const dot = actionId.indexOf(".");
  if (dot <= 0) throw new WorkspaceError("VALIDATION", "actionId must be namespaced as <appSlug>.<actionName>", 400);
  const appSlug = actionId.slice(0, dot).toLowerCase();
  const app = await store.getCatalogApp(appSlug);
  if (!app) throw new WorkspaceError("NOT_FOUND", `Unknown application: ${appSlug}`, 404);

  let action = app.actions.find((a) => a.id === actionId || a.name === actionId.slice(dot + 1));
  if (!action && app.providerKind === "composio") {
    const cfg = await store.getProviderSecret("composio");
    if (cfg) {
      const remote = await composioFetchToolkitActions(cfg, appSlug, 50);
      action = remote.find((a) => a.id === actionId || a.name === actionId.slice(dot + 1));
    }
  }
  if (!action) throw new WorkspaceError("NOT_FOUND", `Unknown action: ${actionId}`, 404);

  const policy = await store.getPolicy();
  const accounts = (await store.listAccounts(appSlug))
    .filter((a) => isAccountAuthorizedForPrincipal(a, principal, { autoShareWithAssistants: policy.autoShareWithAssistants, action }).allowed)
    .map((a) => ({ id: a.id, label: a.label, isDefault: a.isDefault, status: a.status }));

  return { action, accounts };
}

/**
 * Universal Authorized Execution Gateway:
 * 1. Authenticate & check scopes
 * 2. Resolve app, action, and unambiguous connected account (supports project bindings + default + explicit accountId)
 * 3. Enforce policy intersection + destructive approval gate + rate limit
 * 4. Check idempotency ledger
 * 5. Auto-refresh expired OAuth2 tokens where supported
 * 6. Execute via provider adapter (Native HTTP, Remote MCP, Composio, Nango, Custom HTTP, Local Bridge)
 * 7. Redact secrets, wrap output as untrustedExternalContent, record audit ledger, return result
 */
export async function connectExecuteAction(
  store: ConnectStore,
  principal: Principal,
  input: {
    actionId: string;
    args?: Record<string, unknown>;
    accountId?: string;
    projectId?: string;
    idempotencyKey?: string;
    confirmDestructive?: boolean;
    allowLocalhostForTests?: boolean;
  },
): Promise<ConnectExecutionResult> {
  const tStart = Date.now();
  const { action } = await connectGetToolSchema(store, principal, input.actionId);
  if (action.access !== "read") {
    assertScope(principal, "integrations:execute");
  }
  const app = await store.getCatalogApp(action.appSlug);
  if (!app) throw new WorkspaceError("NOT_FOUND", `Application not found: ${action.appSlug}`, 404);

  const policy = await store.getPolicy();

  // Enforce destructive action safety gate
  if (action.access === "destructive" && policy.requireApprovalForDestructive && !input.confirmDestructive) {
    throw new WorkspaceError(
      "FORBIDDEN",
      `Destructive action ${action.id} requires explicit confirmation (confirmDestructive: true) under workspace policy.`,
      403,
    );
  }

  // Enforce per-minute execution rate limit
  const recent = await store.countRecentExecutions(1);
  if (recent >= policy.maxExecutionsPerMinute) {
    throw new WorkspaceError(
      "RATE_LIMITED",
      `UNRIFT Connect rate limit exceeded (${policy.maxExecutionsPerMinute}/min). Retry shortly.`,
      429,
    );
  }

  // Check idempotency key BEFORE calling external provider
  if (input.idempotencyKey) {
    const replay = await store.findIdempotentExecution(input.idempotencyKey);
    if (replay) {
      return {
        ok: true,
        executionId: replay.executionId,
        appSlug: action.appSlug,
        actionId: action.id,
        accountId: input.accountId ?? "idempotent",
        accountLabel: "Cached idempotent replay",
        providerKind: app.providerKind,
        idempotentReplay: true,
        unriftOverheadMs: Date.now() - tStart,
        externalLatencyMs: 0,
        untrustedExternalContent: true,
        data: replay.data,
      };
    }
  }

  // Resolve target connected account safely (multi-account + project-binding + ambiguity protection)
  let targetSafe: SafeConnectAccount | null = null;
  if (input.accountId) {
    const internal = await store.getAccountInternal(input.accountId);
    if (!internal || internal.appSlug !== action.appSlug) {
      throw new WorkspaceError("NOT_FOUND", `Connected account ${input.accountId} not found for ${action.appSlug}`, 404);
    }
    targetSafe = internal;
  } else {
    const candidates = (await store.listAccounts(action.appSlug)).filter(
      (a) =>
        isAccountAuthorizedForPrincipal(a, principal, {
          autoShareWithAssistants: policy.autoShareWithAssistants,
          projectId: input.projectId,
          action,
        }).allowed,
    );

    if (candidates.length === 0) {
      throw new WorkspaceError(
        "UNAUTHORIZED",
        `No authorized connected account available for ${app.name}. Connect ${app.name} in UNRIFT Cloud → Integrations.`,
        401,
      );
    }

    // Prefer explicit project binding if projectId is supplied
    if (input.projectId) {
      const bindings = await store.listProjectBindings(input.projectId);
      const matchBinding = bindings.find((b) => b.appSlug === action.appSlug && candidates.some((c) => c.id === b.accountId));
      if (matchBinding) {
        targetSafe = candidates.find((c) => c.id === matchBinding.accountId) ?? null;
      }
    }

    if (!targetSafe) {
      if (candidates.length === 1) {
        targetSafe = candidates[0]!;
      } else {
        const defaults = candidates.filter((c) => c.isDefault);
        if (defaults.length === 1 && action.access === "read") {
          targetSafe = defaults[0]!;
        } else if (defaults.length === 1 && action.access !== "read") {
          // Safe default if explicitly marked default
          targetSafe = defaults[0]!;
        } else {
          throw new WorkspaceError(
            "VALIDATION",
            `AMBIGUOUS_ACCOUNT: Multiple connected ${app.name} accounts exist (${candidates.map((c) => `${c.id}:${c.label}`).join(", ")}). Pass explicit accountId.`,
            409,
          );
        }
      }
    }
  }

  // Final authorization intersection check on the resolved account
  const authz = isAccountAuthorizedForPrincipal(targetSafe, principal, {
    autoShareWithAssistants: policy.autoShareWithAssistants,
    projectId: input.projectId,
    action,
  });
  if (!authz.allowed) {
    await store.recordExecution({
      idempotencyKey: null,
      assistantId: principal.id,
      assistantName: principal.name,
      projectId: input.projectId ?? null,
      accountId: targetSafe.id,
      appSlug: action.appSlug,
      actionName: action.name,
      providerKind: targetSafe.providerKind,
      status: "denied",
      unriftOverheadMs: Date.now() - tStart,
      externalLatencyMs: 0,
      errorCode: "FORBIDDEN",
      summary: authz.reason ?? "Denied by policy",
    });
    throw new WorkspaceError("FORBIDDEN", authz.reason ?? "Access denied", 403);
  }

  const internalAccount = await store.getAccountInternal(targetSafe.id);
  if (!internalAccount) throw new WorkspaceError("NOT_FOUND", "Account vanished", 404);
  let secrets = await store.getAccountSecrets(internalAccount);

  // Automatic OAuth2 token refresh if near expiry
  if (
    internalAccount.tokenExpiresAt &&
    Date.parse(internalAccount.tokenExpiresAt) - Date.now() < 120_000 &&
    secrets.refreshToken &&
    secrets.tokenUrl
  ) {
    const refreshed = await refreshOAuth2Token(secrets, input.allowLocalhostForTests);
    secrets = { ...secrets, accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken ?? secrets.refreshToken };
    await store.updateAccount(internalAccount.id, {
      secrets,
      tokenExpiresAt: refreshed.expiresAt ?? null,
      status: "connected",
      lastError: null,
    });
  }

  const args = input.args ?? {};
  let externalData: unknown;
  let externalLatencyMs = 0;

  try {
    if (internalAccount.providerKind === "local_mcp") {
      // Honest local Desktop worker availability check (never pretends local resources are remotely available!)
      const devices = await getConnectionsStore().listDesktopDevices();
      const online = devices.filter((d) => d.status === "online" && !d.revokedAt);
      externalData = {
        available: online.length > 0,
        onlineDevices: online.map((d) => ({ id: d.id, name: d.name, platform: d.platform, lastSeenAt: d.lastSeenAt })),
        message: online.length > 0
          ? `${online.length} UNRIFT Desktop local worker(s) online.`
          : "No UNRIFT Desktop local worker is currently online. Power on your computer and open UNRIFT Desktop for local execution.",
      };
    } else if (internalAccount.providerKind === "composio") {
      const cfg = await store.getProviderSecret("composio");
      if (!cfg) throw new WorkspaceError("STORAGE_UNAVAILABLE", "Composio API key not configured", 503);
      const res = await composioExecuteTool(cfg, {
        toolSlug: action.upstreamToolName || action.name,
        connectedAccountId: internalAccount.externalConnectionId || internalAccount.id,
        userId: internalAccount.workspaceId,
        args,
      });
      externalData = res.data;
      externalLatencyMs = res.externalLatencyMs;
    } else if (internalAccount.providerKind === "nango") {
      const cfg = await store.getProviderSecret("nango");
      if (!cfg) throw new WorkspaceError("STORAGE_UNAVAILABLE", "Nango secret key not configured", 503);
      const res = await nangoProxyRequest({ secretKey: cfg.apiKey, host: cfg.baseUrl }, {
        providerConfigKey: action.appSlug,
        connectionId: internalAccount.externalConnectionId || internalAccount.id,
        method: action.http?.method ?? "GET",
        endpoint: action.http?.path ?? "/",
        params: action.http?.method === "GET" ? args : undefined,
        data: action.http?.method !== "GET" ? args : undefined,
      });
      externalData = res.data;
      externalLatencyMs = res.externalLatencyMs;
    } else if (internalAccount.providerKind === "remote_mcp") {
      const endpoint = secrets.endpointUrl || app.remoteMcpUrl;
      if (!endpoint) throw new WorkspaceError("VALIDATION", `No Remote MCP endpoint configured for ${app.name}`, 400);
      const res = await remoteMcpExecuteTool({
        endpointUrl: endpoint,
        toolName: action.upstreamToolName || action.name,
        args,
        bearerToken: secrets.accessToken || secrets.apiKey,
        extraHeaders: secrets.extraHeaders,
        allowLocalhostForTests: input.allowLocalhostForTests,
      });
      externalData = res.data;
      externalLatencyMs = res.externalLatencyMs;
    } else {
      // Native Official API or Custom HTTP / OpenAPI / GraphQL
      const baseUrl = secrets.endpointUrl || app.apiBaseUrl;
      if (!baseUrl) {
        throw new WorkspaceError("VALIDATION", `No API base URL configured for ${app.name}`, 400);
      }
      const res = await executeHttpAction({
        baseUrl,
        action,
        args,
        secrets,
        allowLocalhostForTests: input.allowLocalhostForTests,
      });
      externalData = res.data;
      externalLatencyMs = res.externalLatencyMs;
    }

    const totalMs = Date.now() - tStart;
    const unriftOverheadMs = Math.max(0, totalMs - externalLatencyMs);
    const safeData = sanitizeExternalOutput(externalData);

    await store.recordAccountUsage(internalAccount.id, true);
    const execRec = await store.recordExecution({
      idempotencyKey: input.idempotencyKey ?? null,
      assistantId: principal.id,
      assistantName: principal.name,
      projectId: input.projectId ?? null,
      accountId: internalAccount.id,
      appSlug: action.appSlug,
      actionName: action.name,
      providerKind: internalAccount.providerKind,
      status: "ok",
      unriftOverheadMs,
      externalLatencyMs,
      summary: `Executed ${action.id} via ${internalAccount.label}`,
      cachedResponse: safeData,
    });

    return {
      ok: true,
      executionId: execRec.id,
      appSlug: action.appSlug,
      actionId: action.id,
      accountId: internalAccount.id,
      accountLabel: internalAccount.label,
      providerKind: internalAccount.providerKind,
      idempotentReplay: false,
      unriftOverheadMs,
      externalLatencyMs,
      untrustedExternalContent: true,
      data: safeData,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "External execution failed";
    const totalMs = Date.now() - tStart;
    const isAuthErr = err instanceof WorkspaceError && err.status === 401;
    await store.recordAccountUsage(internalAccount.id, false, msg);
    if (isAuthErr) {
      await store.updateAccount(internalAccount.id, { status: "expired", lastError: redactSecrets(msg) });
    }
    await store.recordExecution({
      idempotencyKey: null,
      assistantId: principal.id,
      assistantName: principal.name,
      projectId: input.projectId ?? null,
      accountId: internalAccount.id,
      appSlug: action.appSlug,
      actionName: action.name,
      providerKind: internalAccount.providerKind,
      status: err instanceof WorkspaceError && err.status === 429 ? "rate_limited" : "error",
      unriftOverheadMs: Math.max(0, totalMs - externalLatencyMs),
      externalLatencyMs,
      errorCode: err instanceof WorkspaceError ? err.code : "ERROR",
      summary: msg,
    });
    throw err;
  }
}

/**
 * Verifies a connected account by performing an actual live read probe (never marks connected blindly).
 */
export async function connectVerifyAccount(
  store: ConnectStore,
  principal: Principal,
  accountId: string,
  allowLocalhostForTests = false,
): Promise<{ ok: boolean; status: string; latencyMs: number; detail: string }> {
  const internal = await store.getAccountInternal(accountId);
  if (!internal) throw new WorkspaceError("NOT_FOUND", `Account not found: ${accountId}`, 404);
  const app = await store.getCatalogApp(internal.appSlug);
  const t0 = Date.now();

  try {
    if (internal.providerKind === "remote_mcp") {
      const secrets = await store.getAccountSecrets(internal);
      const endpoint = secrets.endpointUrl || app?.remoteMcpUrl;
      if (!endpoint) throw new WorkspaceError("VALIDATION", "Remote MCP endpoint URL missing", 400);
      const disc = await remoteMcpDiscoverTools({
        endpointUrl: endpoint,
        appSlug: internal.appSlug,
        bearerToken: secrets.accessToken || secrets.apiKey,
        extraHeaders: secrets.extraHeaders,
        allowLocalhostForTests,
      });
      await store.updateAccount(accountId, {
        status: "connected",
        lastVerifiedAt: new Date().toISOString(),
        lastError: null,
      });
      return {
        ok: true,
        status: "connected",
        latencyMs: disc.latencyMs,
        detail: `Verified Remote MCP (${disc.protocolVersion}) · ${disc.tools.length} tools discovered`,
      };
    }

    const readAction = app?.actions.find((a) => a.access === "read" && !(a.inputSchema.required as string[] | undefined)?.length);
    if (readAction) {
      const res = await connectExecuteAction(store, principal, {
        actionId: readAction.id,
        accountId,
        args: {},
        allowLocalhostForTests,
      });
      await store.updateAccount(accountId, {
        status: "connected",
        lastVerifiedAt: new Date().toISOString(),
        lastError: null,
      });
      return {
        ok: true,
        status: "connected",
        latencyMs: res.externalLatencyMs,
        detail: `Live verification succeeded via ${readAction.id}`,
      };
    }

    // No parameter-free probe exists. Check expiry, but never claim a successful live connection without a provider response.
    const expired = internal.tokenExpiresAt && Date.parse(internal.tokenExpiresAt) <= Date.now();
    if (expired) {
      await store.updateAccount(accountId, { status: "expired", lastError: "Token expired" });
      return { ok: false, status: "expired", latencyMs: Date.now() - t0, detail: "Access token expired; reauthorization required." };
    }
    await store.updateAccount(accountId, { status: "authorization_required", lastVerifiedAt: null, lastError: null });
    return { ok: false, status: "authorization_required", latencyMs: Date.now() - t0, detail: "Account saved. This integration needs a successful provider action to verify its connection." };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Verification failed";
    const isAuth = err instanceof WorkspaceError && err.status === 401;
    await store.updateAccount(accountId, {
      status: isAuth ? "expired" : "degraded",
      lastError: redactSecrets(msg),
    });
    return {
      ok: false,
      status: isAuth ? "expired" : "degraded",
      latencyMs: Date.now() - t0,
      detail: redactSecrets(msg),
    };
  }
}

function sanitizeExternalOutput(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.slice(0, 200).map(sanitizeExternalOutput);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^(access_token|refresh_token|client_secret|password|private_key)$/i.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeExternalOutput(v);
      }
    }
    return out;
  }
  return value;
}
