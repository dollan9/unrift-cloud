import { safeExternalFetch } from "@/lib/connect/ssrf";
import type { ConnectActionDefinition, ConnectCatalogApp, ConnectCategory } from "@/lib/connect/types";
import { WorkspaceError } from "@/lib/workspace/types";

const DEFAULT_COMPOSIO_BASE = "https://backend.composio.dev/api/v3";

function mapCategory(raw: string | undefined): ConnectCategory {
  const s = (raw ?? "").toLowerCase();
  if (s.includes("git") || s.includes("code") || s.includes("source")) return "source_control";
  if (s.includes("dev") || s.includes("engineer")) return "development";
  if (s.includes("cloud") || s.includes("infra") || s.includes("deploy")) return "cloud_infrastructure";
  if (s.includes("mail") || s.includes("email")) return "email";
  if (s.includes("cal")) return "calendar";
  if (s.includes("chat") || s.includes("comm") || s.includes("messag")) return "communication";
  if (s.includes("doc") || s.includes("note") || s.includes("wiki")) return "documents";
  if (s.includes("file") || s.includes("stor") || s.includes("drive")) return "storage";
  if (s.includes("design") || s.includes("figma")) return "design";
  if (s.includes("project") || s.includes("issue") || s.includes("task")) return "project_management";
  if (s.includes("data") || s.includes("sql") || s.includes("db")) return "databases";
  if (s.includes("analy") || s.includes("monitor") || s.includes("metric")) return "analytics";
  if (s.includes("auto") || s.includes("work")) return "automation";
  if (s.includes("social") || s.includes("market")) return "social_media";
  if (s.includes("video") || s.includes("media")) return "video";
  if (s.includes("search") || s.includes("research")) return "research";
  if (s.includes("fin") || s.includes("pay") || s.includes("bill")) return "finance";
  if (s.includes("support") || s.includes("help")) return "customer_support";
  if (s.includes("ai") || s.includes("llm")) return "ai_services";
  if (s.includes("crm") || s.includes("sales") || s.includes("biz")) return "business";
  return "productivity";
}

export interface ComposioConfig {
  apiKey: string;
  baseUrl?: string;
}

function getBase(cfg: ComposioConfig): string {
  return (cfg.baseUrl?.trim() || DEFAULT_COMPOSIO_BASE).replace(/\/+$/, "");
}

/**
 * Fetches live toolkits from Composio v3 API (`GET /toolkits`).
 * Paginates cleanly up to `maxItems` so thousands of upstream connectors are dynamically discoverable.
 */
export async function composioFetchCatalog(
  cfg: ComposioConfig,
  maxItems = 500,
): Promise<{ apps: ConnectCatalogApp[]; totalUpstream: number }> {
  const base = getBase(cfg);
  const apps: ConnectCatalogApp[] = [];
  let cursor: string | null = null;
  let totalUpstream = 0;

  for (let page = 0; page < 10 && apps.length < maxItems; page++) {
    const url = new URL(`${base}/toolkits`);
    url.searchParams.set("limit", String(Math.min(100, maxItems - apps.length)));
    if (cursor) url.searchParams.set("cursor", cursor);

    const res = await safeExternalFetch(url.toString(), {
      method: "GET",
      headers: {
        "x-api-key": cfg.apiKey,
        Accept: "application/json",
      },
      timeoutMs: 12_000,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new WorkspaceError("STORAGE_ERROR", `Composio catalog sync failed (HTTP ${res.status}): ${txt.slice(0, 180)}`, 502);
    }
    const json = (await res.json()) as {
      items?: Array<Record<string, unknown>>;
      total_items?: number;
      next_cursor?: string | null;
    };
    totalUpstream = Number(json.total_items ?? totalUpstream);
    const items = Array.isArray(json.items) ? json.items : [];
    for (const item of items) {
      const slug = String(item.slug ?? item.name ?? "").toLowerCase().trim();
      if (!slug) continue;
      const meta = (item.meta && typeof item.meta === "object" ? item.meta : {}) as Record<string, unknown>;
      const catsRaw = Array.isArray(meta.categories) ? meta.categories : [];
      const cats = catsRaw
        .map((c) => (typeof c === "string" ? mapCategory(c) : mapCategory(String((c as Record<string, unknown>)?.name ?? ""))))
        .filter((v, i, a) => a.indexOf(v) === i);
      const primaryCat: ConnectCategory = cats[0] ?? "productivity";
      const managedSchemes = Array.isArray(item.composio_managed_auth_schemes)
        ? item.composio_managed_auth_schemes.map(String)
        : [];

      apps.push({
        slug,
        name: String(item.name ?? slug),
        description: String(meta.description ?? ""),
        category: primaryCat,
        categories: cats.length ? cats : [primaryCat],
        providerKind: "composio",
        maintenanceClass: "third_party_official_api",
        authMethods: managedSchemes.length > 0 ? ["composio_managed", "oauth2", "api_key"] : ["oauth2", "api_key"],
        managedAuthAvailable: managedSchemes.length > 0,
        logoUrl: typeof meta.logo === "string" ? meta.logo : null,
        docsUrl: typeof meta.app_url === "string" ? meta.app_url : "https://docs.composio.dev/",
        actionCount: Number(meta.tools_count ?? 0),
        actions: [],
        updatedAt: new Date().toISOString(),
      });
    }
    cursor = typeof json.next_cursor === "string" && json.next_cursor ? json.next_cursor : null;
    if (!cursor || items.length === 0) break;
  }

  return { apps, totalUpstream: Math.max(totalUpstream, apps.length) };
}

/**
 * Dynamically fetches tool schemas for a specific toolkit on demand (never loads thousands at once).
 */
export async function composioFetchToolkitActions(
  cfg: ComposioConfig,
  appSlug: string,
  limit = 40,
): Promise<ConnectActionDefinition[]> {
  const base = getBase(cfg);
  const url = new URL(`${base}/tools`);
  url.searchParams.set("toolkit_slug", appSlug);
  url.searchParams.set("limit", String(limit));

  const res = await safeExternalFetch(url.toString(), {
    method: "GET",
    headers: { "x-api-key": cfg.apiKey, Accept: "application/json" },
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    throw new WorkspaceError("STORAGE_ERROR", `Composio tool discovery failed (HTTP ${res.status})`, 502);
  }
  const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
  const items = Array.isArray(json.items) ? json.items : [];
  return items.map((t) => {
    const slug = String(t.slug ?? t.name ?? "action");
    const lower = slug.toLowerCase();
    const access: "read" | "write" | "destructive" = /delete|remove|destroy|purge|drop/.test(lower)
      ? "destructive"
      : /create|update|send|post|put|patch|add|set|upload|merge|close/.test(lower)
        ? "write"
        : "read";
    return {
      id: `${appSlug}.${slug.toLowerCase()}`,
      appSlug,
      name: slug.toLowerCase(),
      title: String(t.name ?? slug),
      description: String(t.description ?? ""),
      access,
      idempotent: access === "read",
      inputSchema: (t.input_parameters && typeof t.input_parameters === "object"
        ? t.input_parameters
        : { type: "object", properties: {} }) as Record<string, unknown>,
      upstreamToolName: slug,
    };
  });
}

/**
 * Creates a Composio Managed OAuth Connect Link so the user authorizes without manual OAuth app setup.
 */
export async function composioCreateConnectLink(
  cfg: ComposioConfig,
  input: { appSlug: string; userId: string; callbackUrl: string },
): Promise<{ redirectUrl: string; connectedAccountId: string | null }> {
  const base = getBase(cfg);
  const res = await safeExternalFetch(`${base}/connected_accounts/link`, {
    method: "POST",
    headers: { "x-api-key": cfg.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: input.userId,
      toolkit_slug: input.appSlug,
      callback_url: input.callbackUrl,
    }),
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new WorkspaceError("STORAGE_ERROR", `Composio connect link failed (HTTP ${res.status}): ${txt.slice(0, 180)}`, 502);
  }
  const json = (await res.json()) as { redirect_url?: string; connected_account_id?: string };
  if (!json.redirect_url) {
    throw new WorkspaceError("STORAGE_ERROR", "Composio did not return a redirect_url", 502);
  }
  return {
    redirectUrl: json.redirect_url,
    connectedAccountId: json.connected_account_id ?? null,
  };
}

/**
 * Executes an authorized action through Composio v3 (`POST /tools/execute/{tool_slug}`).
 */
export async function composioExecuteTool(
  cfg: ComposioConfig,
  input: {
    toolSlug: string;
    connectedAccountId: string;
    userId: string;
    args: Record<string, unknown>;
  },
): Promise<{ data: unknown; externalLatencyMs: number }> {
  const base = getBase(cfg);
  const t0 = Date.now();
  const res = await safeExternalFetch(`${base}/tools/execute/${encodeURIComponent(input.toolSlug)}`, {
    method: "POST",
    headers: { "x-api-key": cfg.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      connected_account_id: input.connectedAccountId,
      user_id: input.userId,
      arguments: input.args,
    }),
    timeoutMs: 25_000,
  });
  const externalLatencyMs = Date.now() - t0;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new WorkspaceError(
      res.status === 429 ? "RATE_LIMITED" : "STORAGE_ERROR",
      `Composio tool execution failed (HTTP ${res.status}): ${JSON.stringify(body).slice(0, 220)}`,
      res.status === 429 ? 429 : 502,
    );
  }
  return { data: body, externalLatencyMs };
}
