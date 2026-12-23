import { safeExternalFetch } from "@/lib/connect/ssrf";
import type { ConnectAuthMethod, ConnectCatalogApp, ConnectCategory } from "@/lib/connect/types";

function cleanSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110);
}

function mapCategory(raw: string): ConnectCategory {
  const s = raw.toLowerCase();
  if (s.includes("git") || s.includes("source")) return "source_control";
  if (s.includes("dev") || s.includes("api") || s.includes("sdk") || s.includes("tool")) return "development";
  if (s.includes("cloud") || s.includes("hosting") || s.includes("infra") || s.includes("deploy")) return "cloud_infrastructure";
  if (s.includes("mail") || s.includes("email")) return "email";
  if (s.includes("cal") || s.includes("schedul")) return "calendar";
  if (s.includes("messag") || s.includes("chat") || s.includes("telecom") || s.includes("comm")) return "communication";
  if (s.includes("doc") || s.includes("wiki") || s.includes("note") || s.includes("cms")) return "documents";
  if (s.includes("stor") || s.includes("drive") || s.includes("file")) return "storage";
  if (s.includes("design") || s.includes("figma")) return "design";
  if (s.includes("project") || s.includes("issue") || s.includes("task") || s.includes("collab")) return "project_management";
  if (s.includes("data") || s.includes("sql") || s.includes("db")) return "databases";
  if (s.includes("analy") || s.includes("monitor") || s.includes("observ") || s.includes("metric")) return "analytics";
  if (s.includes("auto") || s.includes("workflow")) return "automation";
  if (s.includes("social") || s.includes("market") || s.includes("ad")) return "social_media";
  if (s.includes("video") || s.includes("media") || s.includes("audio") || s.includes("entertain")) return "video";
  if (s.includes("search") || s.includes("open_data") || s.includes("news") || s.includes("location")) return "research";
  if (s.includes("fin") || s.includes("pay") || s.includes("bank") || s.includes("account")) return "finance";
  if (s.includes("support") || s.includes("ticket") || s.includes("help")) return "customer_support";
  if (s.includes("ai") || s.includes("machine_learning") || s.includes("llm")) return "ai_services";
  if (s.includes("crm") || s.includes("commerce") || s.includes("sales") || s.includes("enterpr")) return "business";
  return "productivity";
}

function titleFromSlug(slug: string): string {
  return slug
    .split(/[-_./]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

/**
 * Fetches live official MCP servers from https://registry.modelcontextprotocol.io/v0.1/servers
 * Zero API key required; focuses cleanly on unique remote/discoverable servers.
 */
export async function fetchOfficialMcpRegistryCatalog(maxPages = 20): Promise<{
  apps: ConnectCatalogApp[];
  totalUpstream: number;
}> {
  const bySlug = new Map<string, ConnectCatalogApp>();
  let cursor: string | null = null;
  let totalSeen = 0;

  for (let page = 0; page < maxPages; page++) {
    const url = new URL("https://registry.modelcontextprotocol.io/v0.1/servers");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);

    const res = await safeExternalFetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "UNRIFT-Connect/2.0" },
      timeoutMs: 10_000,
    });
    if (!res.ok) break;
    const json = (await res.json().catch(() => null)) as {
      servers?: Array<{ server?: Record<string, unknown> } & Record<string, unknown>>;
      metadata?: { nextCursor?: string | null };
    } | null;
    if (!json || !Array.isArray(json.servers) || json.servers.length === 0) break;

    for (const item of json.servers) {
      totalSeen += 1;
      const srv = (item.server && typeof item.server === "object" ? item.server : item) as Record<string, unknown>;
      const rawName = String(srv.name ?? "").trim();
      if (!rawName) continue;
      const remotes = Array.isArray(srv.remotes) ? (srv.remotes as Array<Record<string, unknown>>) : [];
      const streamable = remotes.find((r) => typeof r.url === "string" && r.url.startsWith("https://"));
      // Prioritize remote-connectable or well-described servers
      const shortPart = rawName.includes("/") ? rawName.split("/").slice(-1)[0]! : rawName;
      const slug = cleanSlug(streamable ? shortPart : rawName.replace("/", "-"));
      if (!slug || bySlug.has(slug)) continue;

      const title = String(srv.title ?? "").trim() || titleFromSlug(shortPart);
      const description = String(srv.description ?? "").trim().slice(0, 320);
      const icons = Array.isArray(srv.icons) ? (srv.icons as Array<Record<string, unknown>>) : [];
      const iconSrc = typeof icons[0]?.src === "string" && icons[0].src.startsWith("https://") ? icons[0].src : null;
      const docsUrl =
        typeof srv.websiteUrl === "string"
          ? srv.websiteUrl
          : typeof (srv.repository as Record<string, unknown> | undefined)?.url === "string"
            ? String((srv.repository as Record<string, unknown>).url)
            : "https://registry.modelcontextprotocol.io/";

      const cat = mapCategory(`${rawName} ${title} ${description}`);
      bySlug.set(slug, {
        slug,
        name: title,
        description: description || `${title} official Model Context Protocol integration.`,
        category: cat,
        categories: [cat],
        providerKind: "remote_mcp",
        sources: ["mcp_registry"],
        maintenanceClass: streamable ? "official_remote_mcp" : "community",
        authMethods: streamable ? ["remote_mcp_oauth", "bearer"] : ["none"],
        managedAuthAvailable: false,
        logoUrl: iconSrc,
        docsUrl,
        remoteMcpUrl: streamable ? String(streamable.url) : null,
        popularityScore: streamable ? 65 : 25,
        metadata: {
          mcpRegistryName: rawName,
          hasRemoteEndpoint: Boolean(streamable),
          upstreamSources: ["mcp_registry"],
        },
        actionCount: 0,
        actions: [],
        updatedAt: new Date().toISOString(),
      });
    }

    cursor = typeof json.metadata?.nextCursor === "string" && json.metadata.nextCursor ? json.metadata.nextCursor : null;
    if (!cursor) break;
  }

  return { apps: [...bySlug.values()], totalUpstream: Math.max(totalSeen, bySlug.size) };
}

/**
 * Fetches live 2,500+ OpenAPI specifications from https://api.apis.guru/v2/list.json
 * Stores swaggerUrl in metadata.openapiSpecUrl so actions/schemas load on demand without bloating DB/UI.
 */
export async function fetchApisGuruCatalog(): Promise<{
  apps: ConnectCatalogApp[];
  totalUpstream: number;
}> {
  const res = await safeExternalFetch("https://api.apis.guru/v2/list.json", {
    method: "GET",
    headers: { Accept: "application/json", "User-Agent": "UNRIFT-Connect/2.0" },
    timeoutMs: 18_000,
  });
  if (!res.ok) {
    throw new Error(`APIs.guru catalog returned HTTP ${res.status}`);
  }
  const raw = (await res.json()) as Record<string, {
    preferred?: string;
    versions?: Record<string, {
      swaggerUrl?: string;
      openapiVer?: string;
      info?: {
        title?: string;
        description?: string;
        "x-logo"?: { url?: string };
        "x-apisguru-categories"?: string[];
        "x-providerName"?: string;
        contact?: { url?: string };
      };
    }>;
  }>;

  const bySlug = new Map<string, ConnectCatalogApp>();
  const entries = Object.entries(raw);

  for (const [apiKey, record] of entries) {
    const preferredVer = record.preferred && record.versions?.[record.preferred]
      ? record.versions[record.preferred]
      : Object.values(record.versions ?? {})[0];
    if (!preferredVer) continue;
    const info = preferredVer.info ?? {};
    const providerHost = apiKey.split(":")[0] ?? apiKey;
    const providerBrand = info["x-providerName"] || providerHost.replace(/^www\./, "").split(".")[0] || apiKey;
    const rawSlug = cleanSlug(apiKey.includes(":") ? apiKey.replace(":", "-") : providerBrand);
    if (!rawSlug || bySlug.has(rawSlug)) continue;

    const rawTitle = String(info.title ?? titleFromSlug(providerBrand)).trim();
    const rawDesc = String(info.description ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 280);
    const catsRaw = Array.isArray(info["x-apisguru-categories"]) ? info["x-apisguru-categories"] : [];
    const cats = catsRaw.map(mapCategory).filter((v, i, a) => a.indexOf(v) === i);
    const primaryCat = cats[0] ?? mapCategory(`${rawTitle} ${rawDesc}`);

    const logoRaw = info["x-logo"]?.url;
    const logoUrl = typeof logoRaw === "string" && logoRaw.startsWith("https://") ? logoRaw : null;
    const docsUrl = typeof info.contact?.url === "string" && info.contact.url.startsWith("https://")
      ? info.contact.url
      : `https://${providerHost}`;
    const swaggerUrl = typeof preferredVer.swaggerUrl === "string" && preferredVer.swaggerUrl.startsWith("https://")
      ? preferredVer.swaggerUrl
      : null;

    bySlug.set(rawSlug, {
      slug: rawSlug,
      name: rawTitle.slice(0, 90),
      description: rawDesc || `OpenAPI ${preferredVer.openapiVer ?? "3.0"} integration for ${rawTitle}.`,
      category: primaryCat,
      categories: cats.length ? cats : [primaryCat],
      providerKind: "apis_guru",
      sources: ["apis_guru"],
      maintenanceClass: "third_party_official_api",
      authMethods: ["api_key", "bearer", "oauth2"],
      managedAuthAvailable: false,
      logoUrl,
      docsUrl,
      apiBaseUrl: `https://${providerHost}`,
      openapiSpecUrl: swaggerUrl,
      popularityScore: logoUrl ? 48 : 30,
      metadata: {
        apisGuruId: apiKey,
        openapiSpecUrl: swaggerUrl,
        openapiVersion: preferredVer.openapiVer ?? "3.0",
        upstreamSources: ["apis_guru"],
      },
      actionCount: 1, // Minimum 1 discoverable OpenAPI spec; exact count updates when inspected
      actions: [],
      updatedAt: new Date().toISOString(),
    });
  }

  return { apps: [...bySlug.values()], totalUpstream: entries.length };
}

/**
 * Fetches Nango's open-source provider templates from GitHub (1,800+ integrations, MIT/Apache, zero API key required).
 */
export async function fetchNangoOpenSourceProviders(): Promise<{
  apps: ConnectCatalogApp[];
  totalUpstream: number;
}> {
  const res = await safeExternalFetch(
    "https://raw.githubusercontent.com/NangoHQ/nango/master/packages/providers/providers.yaml",
    {
      method: "GET",
      headers: { Accept: "text/plain", "User-Agent": "UNRIFT-Connect/2.0" },
      timeoutMs: 15_000,
    },
  );
  if (!res.ok) {
    throw new Error(`Nango open-source catalog returned HTTP ${res.status}`);
  }
  const yaml = await res.text();
  const lines = yaml.split(/\r?\n/);

  const apps: ConnectCatalogApp[] = [];
  let currentSlug: string | null = null;
  let displayName = "";
  let authMode = "OAUTH2";
  let docsUrl: string | null = null;
  let proxyBase: string | null = null;
  let cats: string[] = [];

  const flush = () => {
    if (!currentSlug) return;
    const slug = cleanSlug(currentSlug);
    if (!slug) return;
    const name = displayName.trim() || titleFromSlug(slug);
    const authMethods: ConnectAuthMethod[] =
      authMode === "API_KEY"
        ? ["api_key", "nango_managed"]
        : authMode === "BASIC"
          ? ["api_key", "bearer"]
          : ["oauth2", "nango_managed"];
    const parsedCats = cats.map(mapCategory).filter((v, i, a) => a.indexOf(v) === i);
    const primaryCat = parsedCats[0] ?? mapCategory(`${slug} ${name}`);

    apps.push({
      slug,
      name,
      description: `${name} integration template (${authMode.toLowerCase().replace("_", " ")}).`,
      category: primaryCat,
      categories: parsedCats.length ? parsedCats : [primaryCat],
      providerKind: "nango_oss",
      sources: ["nango_oss"],
      maintenanceClass: "third_party_official_api",
      authMethods,
      managedAuthAvailable: authMode === "OAUTH2",
      docsUrl: docsUrl || "https://docs.nango.dev/",
      apiBaseUrl: proxyBase,
      popularityScore: authMode === "OAUTH2" ? 55 : 40,
      metadata: {
        nangoProvider: currentSlug,
        authMode,
        upstreamSources: ["nango_oss"],
      },
      actionCount: 0,
      actions: [],
      updatedAt: new Date().toISOString(),
    });
  };

  for (const line of lines) {
    const topMatch = /^([a-zA-Z0-9_-]+):\s*$/.exec(line);
    if (topMatch) {
      flush();
      currentSlug = topMatch[1]!;
      displayName = "";
      authMode = "OAUTH2";
      docsUrl = null;
      proxyBase = null;
      cats = [];
      continue;
    }
    if (!currentSlug) continue;
    const kv = /^\s{4}([a-zA-Z0-9_]+):\s*(.*)$/.exec(line);
    if (kv) {
      const k = kv[1]!;
      const v = kv[2]!.replace(/^['"]|['"]$/g, "").trim();
      if (k === "display_name") displayName = v;
      else if (k === "auth_mode") authMode = v.toUpperCase();
      else if (k === "docs" && v.startsWith("https://")) docsUrl = v;
      else if (k === "base_url" && v.startsWith("https://")) proxyBase = v;
      continue;
    }
    const catItem = /^\s{8}-\s+([a-zA-Z0-9_-]+)\s*$/.exec(line);
    if (catItem) {
      cats.push(catItem[1]!);
    }
  }
  flush();

  return { apps, totalUpstream: apps.length };
}
