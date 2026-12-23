import { safeExternalFetch } from "@/lib/connect/ssrf";
import type { ConnectAccountSecretPayload, ConnectActionDefinition } from "@/lib/connect/types";
import { WorkspaceError } from "@/lib/workspace/types";

/**
 * Parses an OpenAPI 3.x JSON specification into validated, namespaced UNRIFT Connect actions.
 * Never executes code from the specification — pure structural schema extraction.
 */
export function parseOpenApiSpecToActions(
  appSlug: string,
  spec: Record<string, unknown>,
): { baseUrl: string | null; title: string; version: string; actions: ConnectActionDefinition[] } {
  const info = (spec.info && typeof spec.info === "object" ? spec.info : {}) as Record<string, unknown>;
  const servers = Array.isArray(spec.servers) ? (spec.servers as Array<Record<string, unknown>>) : [];
  const baseUrl = typeof servers[0]?.url === "string" ? servers[0].url.replace(/\/+$/, "") : null;
  const paths = (spec.paths && typeof spec.paths === "object" ? spec.paths : {}) as Record<string, Record<string, unknown>>;

  const actions: ConnectActionDefinition[] = [];
  const methods = ["get", "post", "put", "patch", "delete"] as const;

  for (const [pathTemplate, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const m of methods) {
      const op = pathItem[m];
      if (!op || typeof op !== "object") continue;
      const opObj = op as Record<string, unknown>;
      const opId =
        typeof opObj.operationId === "string" && opObj.operationId.trim()
          ? opObj.operationId.trim().replace(/[^a-zA-Z0-9._-]/g, "_")
          : `${m}_${pathTemplate.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`;

      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      const queryParams: string[] = [];
      const bodyParams: string[] = [];

      const params = Array.isArray(opObj.parameters) ? (opObj.parameters as Array<Record<string, unknown>>) : [];
      for (const p of params) {
        const pName = typeof p.name === "string" ? p.name : "";
        if (!pName) continue;
        properties[pName] = (p.schema && typeof p.schema === "object" ? p.schema : { type: "string" }) as Record<string, unknown>;
        if (p.required === true) required.push(pName);
        if (p.in === "query") queryParams.push(pName);
      }

      const reqBody = opObj.requestBody as Record<string, unknown> | undefined;
      const jsonSchema = (reqBody?.content as Record<string, Record<string, unknown>> | undefined)?.["application/json"]?.schema as Record<string, unknown> | undefined;
      if (jsonSchema && typeof jsonSchema.properties === "object" && jsonSchema.properties) {
        for (const [k, v] of Object.entries(jsonSchema.properties as Record<string, unknown>)) {
          properties[k] = v;
          bodyParams.push(k);
        }
        if (Array.isArray(jsonSchema.required)) {
          for (const reqKey of jsonSchema.required) {
            if (typeof reqKey === "string" && !required.includes(reqKey)) required.push(reqKey);
          }
        }
      }

      const access: "read" | "write" | "destructive" =
        m === "delete" ? "destructive" : m === "get" ? "read" : "write";

      actions.push({
        id: `${appSlug}.${opId}`,
        appSlug,
        name: opId,
        title: typeof opObj.summary === "string" && opObj.summary.trim() ? opObj.summary.trim() : opId,
        description: typeof opObj.description === "string" ? opObj.description.slice(0, 300) : `${m.toUpperCase()} ${pathTemplate}`,
        access,
        idempotent: m === "get" || m === "put",
        inputSchema: {
          type: "object",
          ...(required.length ? { required } : {}),
          properties,
        },
        http: {
          method: m.toUpperCase() as "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
          path: pathTemplate,
          queryParams,
          bodyParams,
        },
      });
      if (actions.length >= 150) break;
    }
    if (actions.length >= 150) break;
  }

  return {
    baseUrl,
    title: typeof info.title === "string" ? info.title : appSlug,
    version: typeof info.version === "string" ? info.version : "1.0.0",
    actions,
  };
}

/**
 * Executes a Native Official API, OpenAPI, REST, or GraphQL action with server-side credentials.
 * Enforces SSRF guard, path-param interpolation, and bounded timeouts.
 */
export async function executeHttpAction(input: {
  baseUrl: string;
  action: ConnectActionDefinition;
  args: Record<string, unknown>;
  secrets: ConnectAccountSecretPayload;
  allowLocalhostForTests?: boolean;
}): Promise<{ data: unknown; status: number; externalLatencyMs: number }> {
  const tpl = input.action.http;
  if (!tpl) {
    throw new WorkspaceError("VALIDATION", `Action ${input.action.id} has no HTTP execution template`, 400);
  }

  // Interpolate path templates such as /repos/{owner}/{repo}/issues
  let resolvedPath = tpl.path;
  const usedKeys = new Set<string>();
  resolvedPath = resolvedPath.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    const val = input.args[key];
    if (val === undefined || val === null || String(val).trim() === "") {
      throw new WorkspaceError("VALIDATION", `Missing required path parameter: ${key}`, 400);
    }
    usedKeys.add(key);
    return encodeURIComponent(String(val));
  });

  const cleanBase = (input.secrets.endpointUrl?.trim() || input.baseUrl).replace(/\/+$/, "");
  const fullUrl = new URL(resolvedPath.startsWith("http") ? resolvedPath : `${cleanBase}${resolvedPath.startsWith("/") ? "" : "/"}${resolvedPath}`);

  if (tpl.queryParams) {
    for (const qk of tpl.queryParams) {
      if (input.args[qk] !== undefined && input.args[qk] !== null) {
        fullUrl.searchParams.set(qk, String(input.args[qk]));
        usedKeys.add(qk);
      }
    }
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "UNRIFT-Connect/1.0",
    ...(tpl.headers ?? {}),
    ...(input.secrets.extraHeaders ?? {}),
  };

  // Inject server-side credentials cleanly (never exposed back to AI)
  const token = input.secrets.accessToken || input.secrets.apiKey;
  if (token) {
    const headerName = input.secrets.headerName?.trim() || "Authorization";
    const prefix = input.secrets.headerPrefix !== undefined ? input.secrets.headerPrefix : headerName.toLowerCase() === "authorization" ? "Bearer " : "";
    headers[headerName] = `${prefix}${token}`;
  }

  let bodyStr: string | undefined;
  if (tpl.graphqlQuery) {
    headers["Content-Type"] = "application/json";
    bodyStr = JSON.stringify({ query: tpl.graphqlQuery, variables: input.args });
  } else if (tpl.method !== "GET" && tpl.method !== "DELETE") {
    headers["Content-Type"] = "application/json";
    if (tpl.bodyParams && tpl.bodyParams.length > 0) {
      const payload: Record<string, unknown> = {};
      for (const bk of tpl.bodyParams) {
        if (input.args[bk] !== undefined) payload[bk] = input.args[bk];
      }
      bodyStr = JSON.stringify(payload);
    } else {
      const rest: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input.args)) {
        if (!usedKeys.has(k)) rest[k] = v;
      }
      if (Object.keys(rest).length > 0) bodyStr = JSON.stringify(rest);
    }
  }

  const t0 = Date.now();
  const res = await safeExternalFetch(fullUrl.toString(), {
    method: tpl.method,
    headers,
    body: bodyStr,
    timeoutMs: 20_000,
    allowLocalhostForTests: input.allowLocalhostForTests,
  });
  const externalLatencyMs = Date.now() - t0;
  const ct = res.headers.get("content-type") ?? "";
  const data = ct.includes("application/json")
    ? await res.json().catch(() => null)
    : await res.text().catch(() => "");

  if (!res.ok) {
    const code =
      res.status === 401 || res.status === 403
        ? "UNAUTHORIZED"
        : res.status === 429
          ? "RATE_LIMITED"
          : "STORAGE_ERROR";
    const snippet = typeof data === "string" ? data.slice(0, 200) : JSON.stringify(data).slice(0, 200);
    throw new WorkspaceError(
      code,
      `External API ${input.action.appSlug} returned HTTP ${res.status}: ${snippet}`,
      res.status === 401 || res.status === 403 ? 401 : res.status === 429 ? 429 : 502,
    );
  }

  return { data, status: res.status, externalLatencyMs };
}

/**
 * Refreshes an OAuth 2.0 access token automatically when `tokenExpiresAt` is near expiry.
 */
export async function refreshOAuth2Token(
  secrets: ConnectAccountSecretPayload,
  allowLocalhostForTests = false,
): Promise<{ accessToken: string; refreshToken?: string; expiresAt?: string }> {
  if (!secrets.refreshToken || !secrets.tokenUrl) {
    throw new WorkspaceError("UNAUTHORIZED", "Token expired and no refresh_token/tokenUrl is configured. Reauthorize the account.", 401);
  }
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: secrets.refreshToken,
  });
  if (secrets.oauthClientId) params.set("client_id", secrets.oauthClientId);
  if (secrets.oauthClientSecret) params.set("client_secret", secrets.oauthClientSecret);

  const res = await safeExternalFetch(secrets.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: params.toString(),
    timeoutMs: 12_000,
    allowLocalhostForTests,
  });
  if (!res.ok) {
    throw new WorkspaceError("UNAUTHORIZED", `OAuth token refresh failed (HTTP ${res.status}). Reauthorization required.`, 401);
  }
  const json = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new WorkspaceError("UNAUTHORIZED", "OAuth refresh response did not contain access_token", 401);
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? secrets.refreshToken,
    expiresAt: typeof json.expires_in === "number"
      ? new Date(Date.now() + Math.max(60, json.expires_in) * 1000).toISOString()
      : undefined,
  };
}
