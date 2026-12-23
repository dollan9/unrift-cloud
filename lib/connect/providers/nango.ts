import { safeExternalFetch } from "@/lib/connect/ssrf";
import type { ConnectCatalogApp } from "@/lib/connect/types";
import { WorkspaceError } from "@/lib/workspace/types";

const DEFAULT_NANGO_HOST = "https://api.nango.dev";

export interface NangoConfig {
  secretKey: string;
  host?: string;
}

function getHost(cfg: NangoConfig): string {
  return (cfg.host?.trim() || DEFAULT_NANGO_HOST).replace(/\/+$/, "");
}

/**
 * Lists configured integrations from a Nango Cloud or self-hosted Nango instance.
 */
export async function nangoFetchIntegrations(cfg: NangoConfig): Promise<ConnectCatalogApp[]> {
  const host = getHost(cfg);
  const res = await safeExternalFetch(`${host}/config`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      Accept: "application/json",
    },
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new WorkspaceError("STORAGE_ERROR", `Nango catalog sync failed (HTTP ${res.status}): ${txt.slice(0, 180)}`, 502);
  }
  const json = (await res.json()) as { configs?: Array<Record<string, unknown>> };
  const configs = Array.isArray(json.configs) ? json.configs : [];
  return configs.map((c) => {
    const slug = String(c.unique_key ?? c.provider ?? "").toLowerCase().trim();
    return {
      slug,
      name: String(c.display_name ?? c.provider ?? slug),
      description: `Managed via Nango integration (${String(c.provider ?? slug)}).`,
      category: "productivity",
      categories: ["productivity"],
      providerKind: "nango",
      maintenanceClass: "third_party_official_api",
      authMethods: ["nango_managed", "oauth2"],
      managedAuthAvailable: true,
      docsUrl: "https://docs.nango.dev/",
      actionCount: 0,
      actions: [],
      updatedAt: new Date().toISOString(),
    };
  });
}

/**
 * Creates a Nango Connect Session token for seamless end-user OAuth authorization.
 */
export async function nangoCreateConnectSession(
  cfg: NangoConfig,
  input: { endUserId: string; appSlug: string },
): Promise<{ token: string; connectLink: string }> {
  const host = getHost(cfg);
  const res = await safeExternalFetch(`${host}/connect/sessions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      end_user: { id: input.endUserId },
      allowed_integrations: [input.appSlug],
    }),
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new WorkspaceError("STORAGE_ERROR", `Nango connect session failed (HTTP ${res.status}): ${txt.slice(0, 180)}`, 502);
  }
  const json = (await res.json()) as { data?: { token?: string; connect_link?: string } };
  if (!json.data?.connect_link) {
    throw new WorkspaceError("STORAGE_ERROR", "Nango did not return a connect_link", 502);
  }
  return { token: json.data.token ?? "", connectLink: json.data.connect_link };
}

/**
 * Executes an authenticated proxy request through Nango (`/{endpoint}` with Nango proxy headers).
 */
export async function nangoProxyRequest(
  cfg: NangoConfig,
  input: {
    providerConfigKey: string;
    connectionId: string;
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    endpoint: string;
    params?: Record<string, unknown>;
    data?: Record<string, unknown>;
  },
): Promise<{ data: unknown; externalLatencyMs: number }> {
  const host = getHost(cfg);
  const cleanEndpoint = input.endpoint.startsWith("/") ? input.endpoint : `/${input.endpoint}`;
  const url = new URL(`${host}/proxy${cleanEndpoint}`);
  if (input.params) {
    for (const [k, v] of Object.entries(input.params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  const t0 = Date.now();
  const res = await safeExternalFetch(url.toString(), {
    method: input.method,
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      "Provider-Config-Key": input.providerConfigKey,
      "Connection-Id": input.connectionId,
      "Content-Type": "application/json",
    },
    body: input.method !== "GET" && input.data ? JSON.stringify(input.data) : undefined,
    timeoutMs: 25_000,
  });
  const externalLatencyMs = Date.now() - t0;
  const body = await res.json().catch(async () => ({ text: await res.text().catch(() => "") }));
  if (!res.ok) {
    throw new WorkspaceError(
      res.status === 429 ? "RATE_LIMITED" : "STORAGE_ERROR",
      `Nango proxy execution failed (HTTP ${res.status}): ${JSON.stringify(body).slice(0, 220)}`,
      res.status === 429 ? 429 : 502,
    );
  }
  return { data: body, externalLatencyMs };
}
