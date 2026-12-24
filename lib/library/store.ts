import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ensurePgMigrated, getPgPool, isPostgresConfigured } from "@/lib/storage/pg";
import { getWorkspaceStore } from "@/lib/workspace";
import { OWNER_PRINCIPAL, slugify } from "@/lib/workspace/security";
import type { IntelligenceItem, Principal } from "@/lib/workspace/types";
import {
  AI_HOST_REGISTRY,
  computeHonestDeploymentStatus,
  getHostDescriptor,
  resolveHostTargets,
  selectDeliveryMethod,
} from "./hosts";
import {
  deriveShortSummary,
  extractSkillMetadata,
  isCreatedOrigin,
  sanitizePackageRef,
  sanitizeSourceUrl,
} from "./metadata";

function sha256Content(text: string): string {
  return createHash("sha256").update(text ?? "", "utf8").digest("hex").slice(0, 16);
}
import type {
  ArtifactOrigin,
  DeploymentRecord,
  DistributionPolicy,
  EnrichedSkill,
  PluginLifecycleState,
  PluginRecord,
  PluginRuntimeMode,
  PluginType,
} from "./types";

const DEFAULT_WORKSPACE_ID = "ws_default";

interface LibraryFileData {
  plugins: Omit<PluginRecord, "isCreated" | "deployments">[];
  deployments: DeploymentRecord[];
  skillOverrides: Record<string, Record<string, unknown>>;
}

function defaultPlugins(nowIso: string): Omit<PluginRecord, "isCreated" | "deployments">[] {
  return [
    {
      id: "plg_unrift_core",
      slug: "unrift-core",
      name: "UNRIFT Core",
      shortDescription: "Core MCP bridge providing shared memory, rules, tasks, projects, and skill discovery across connected AIs.",
      documentation: "## UNRIFT Core\n\nConnects compatible coding assistants to your canonical UNRIFT workspace over Streamable HTTP MCP.\n\n### Exposed Capabilities\n- Session bootstrap and project context preparation\n- Memory, rules, and verified knowledge search\n- Task claiming, checkpoints, and handoffs\n- Skill and plugin catalog discovery\n\n### Authorization\nRequires OAuth 2.1 or a scoped Bearer token.",
      version: "1.0.0",
      origin: "unrift_official",
      publisher: "UNRIFT",
      sourceUrl: null,
      creatorIdentity: null,
      packageRef: "plugins/unrift",
      pluginType: "mcp",
      runtimeMode: "hybrid",
      supportedHosts: ["cursor", "claude-code", "codex", "qoder", "kilo-code", "cline", "roo-code", "windsurf", "antigravity", "gemini-cli", "opencode", "github-copilot"],
      supportedOs: ["linux", "macos", "windows"],
      requiredPermissions: ["project:read", "memory:read", "knowledge:read", "rule:read", "skill:read"],
      dependencies: [],
      associatedSkillIds: [],
      capabilities: ["session.bootstrap", "context.prepare", "search", "execute"],
      distribution: { scope: "all_coding_ais", assignedHosts: [], requireApprovalForExecution: false },
      enabled: true,
      lifecycleState: "available",
      verification: "unverified",
      updateAvailable: null,
      contentHash: sha256Content("unrift-core:1.0.0"),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "plg_github",
      slug: "github-integration",
      name: "GitHub Integration",
      shortDescription: "Access repositories, pull requests, issues, Actions logs, and code search through authorized GitHub tools.",
      documentation: "## GitHub Integration\n\nExposes repository inspection, pull request workflows, and CI log access via the GitHub CLI or MCP connector.\n\n### Authorization\nRequires explicit GitHub account sign-in or token.",
      version: "1.0.0",
      origin: "third_party",
      publisher: "GitHub",
      sourceUrl: "https://github.com/cli/cli",
      creatorIdentity: null,
      packageRef: null,
      pluginType: "integration",
      runtimeMode: "remote",
      supportedHosts: ["cursor", "claude-code", "codex", "qoder", "antigravity", "gemini-cli", "github-copilot"],
      supportedOs: ["linux", "macos", "windows"],
      requiredPermissions: ["repo:read", "pull_requests:write", "issues:read"],
      dependencies: [],
      associatedSkillIds: [],
      capabilities: ["repos.list", "pulls.view", "issues.search", "actions.logs"],
      distribution: { scope: "all_coding_ais", assignedHosts: [], requireApprovalForExecution: true },
      enabled: true,
      lifecycleState: "available",
      verification: "unverified",
      updateAvailable: null,
      contentHash: sha256Content("github-integration:1.0.0"),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "plg_unity",
      slug: "unity-integration",
      name: "Unity Integration",
      shortDescription: "Connects coding assistants to live Unity Editor scenes, prefabs, build status, and console diagnostics.",
      documentation: "## Unity Integration\n\nProvides MCP tooling to inspect active Unity scenes, run Editor actions, and query compile/console state.\n\n### Requirements\nRequires a local Unity Editor instance with the bridge enabled.",
      version: "1.0.0",
      origin: "third_party",
      publisher: "Unity / Local Bridge",
      sourceUrl: null,
      creatorIdentity: null,
      packageRef: null,
      pluginType: "mcp",
      runtimeMode: "local",
      supportedHosts: ["cursor", "claude-code", "codex", "antigravity", "gemini-cli"],
      supportedOs: ["linux", "macos", "windows"],
      requiredPermissions: ["editor:read", "scene:write", "build:execute"],
      dependencies: [],
      associatedSkillIds: [],
      capabilities: ["unity.scene.inspect", "unity.console.read", "unity.build.status"],
      distribution: { scope: "selected_coding_ais", assignedHosts: ["cursor", "claude-code", "antigravity"], requireApprovalForExecution: true },
      enabled: true,
      lifecycleState: "available",
      verification: "unverified",
      updateAvailable: null,
      contentHash: sha256Content("unity-integration:1.0.0"),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "plg_blender",
      slug: "blender-integration",
      name: "Blender Integration",
      shortDescription: "Execute headless or interactive Blender Python scripts for mesh inspection, rigging, baking, and export.",
      documentation: "## Blender Integration\n\nEnables AI assistants to inspect `.blend` scenes, verify UV/skin weights, and execute automated export checks.\n\n### Requirements\nRequires local Blender installation.",
      version: "1.0.0",
      origin: "manual",
      publisher: "Local Workspace",
      sourceUrl: null,
      creatorIdentity: "Owner",
      packageRef: null,
      pluginType: "cli",
      runtimeMode: "local",
      supportedHosts: ["cursor", "claude-code", "codex", "antigravity"],
      supportedOs: ["linux", "macos", "windows"],
      requiredPermissions: ["filesystem:workspace", "process:blender"],
      dependencies: [],
      associatedSkillIds: [],
      capabilities: ["blender.inspect", "blender.export", "blender.qa"],
      distribution: { scope: "selected_coding_ais", assignedHosts: ["cursor", "claude-code", "antigravity"], requireApprovalForExecution: true },
      enabled: true,
      lifecycleState: "available",
      verification: "unverified",
      updateAvailable: null,
      contentHash: sha256Content("blender-integration:1.0.0"),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "plg_davinci_resolve",
      slug: "davinci-resolve-control",
      name: "DaVinci Resolve Control",
      shortDescription: "Control DaVinci Resolve timelines, media bins, Fusion compositions, and frame verification previews.",
      documentation: "## DaVinci Resolve Control\n\nCustom local integration allowing authorized AI agents to inspect timelines, organize media pools, and capture QA preview frames.\n\n### Safety\nNever triggers final export renders without explicit user request.",
      version: "1.0.0",
      origin: "ai_created",
      publisher: "Custom",
      sourceUrl: null,
      creatorIdentity: "agent:unrift",
      packageRef: null,
      pluginType: "integration",
      runtimeMode: "local",
      supportedHosts: ["cursor", "claude-code", "codex", "antigravity"],
      supportedOs: ["linux", "macos", "windows"],
      requiredPermissions: ["resolve:read", "timeline:write"],
      dependencies: [],
      associatedSkillIds: [],
      capabilities: ["resolve.timeline.inspect", "resolve.frame.capture", "resolve.bin.manage"],
      distribution: { scope: "selected_coding_ais", assignedHosts: ["cursor", "claude-code", "antigravity"], requireApprovalForExecution: true },
      enabled: true,
      lifecycleState: "available",
      verification: "unverified",
      updateAvailable: null,
      contentHash: sha256Content("davinci-resolve-control:1.0.0"),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "plg_browser_automation",
      slug: "browser-automation",
      name: "Browser Automation",
      shortDescription: "Inspect live web pages, capture desktop and mobile screenshots, verify layouts, and test interactive flows.",
      documentation: "## Browser Automation\n\nProvides headless Chromium automation via Playwright or Chrome DevTools MCP for visual QA and regression checks.",
      version: "1.0.0",
      origin: "third_party",
      publisher: "Playwright / DevTools",
      sourceUrl: "https://playwright.dev",
      creatorIdentity: null,
      packageRef: null,
      pluginType: "mcp",
      runtimeMode: "local",
      supportedHosts: ["cursor", "claude-code", "codex", "antigravity", "gemini-cli"],
      supportedOs: ["linux", "macos", "windows"],
      requiredPermissions: ["browser:navigate", "browser:screenshot"],
      dependencies: [],
      associatedSkillIds: [],
      capabilities: ["page.navigate", "page.screenshot", "page.evaluate"],
      distribution: { scope: "all_coding_ais", assignedHosts: [], requireApprovalForExecution: false },
      enabled: true,
      lifecycleState: "available",
      verification: "unverified",
      updateAvailable: null,
      contentHash: sha256Content("browser-automation:1.0.0"),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

function hydratePlugin(
  raw: Omit<PluginRecord, "isCreated" | "deployments">,
  deployments: DeploymentRecord[],
): PluginRecord {
  return {
    ...raw,
    isCreated: isCreatedOrigin(raw.origin),
    deployments: deployments.filter((d) => d.artifactKind === "plugin" && d.artifactId === raw.id),
  };
}

function getFilePath(): string | null {
  const configuredDir = process.env.UNRIFT_WORKSPACE_DIR?.trim();
  const mode = (process.env.UNRIFT_ADAPTER || "").trim().toLowerCase();
  if (configuredDir) return join(configuredDir, "library.json");
  if (mode === "mock") return null;
  if (isPostgresConfigured()) return null;
  if (process.env.VERCEL) return "/tmp/unrift-workspace/library.json";
  return join(process.cwd(), ".unrift-workspace", "library.json");
}

const g = globalThis as typeof globalThis & { __unriftLibraryMemory?: LibraryFileData };

async function readLocalData(): Promise<LibraryFileData> {
  const filePath = getFilePath();
  if (!filePath) {
    if (!g.__unriftLibraryMemory) {
      g.__unriftLibraryMemory = {
        plugins: defaultPlugins(new Date().toISOString()),
        deployments: [],
        skillOverrides: {},
      };
    }
    return g.__unriftLibraryMemory;
  }
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LibraryFileData>;
    return {
      plugins: Array.isArray(parsed.plugins) ? parsed.plugins : defaultPlugins(new Date().toISOString()),
      deployments: Array.isArray(parsed.deployments) ? parsed.deployments : [],
      skillOverrides: parsed.skillOverrides && typeof parsed.skillOverrides === "object" ? parsed.skillOverrides : {},
    };
  } catch {
    const seeded: LibraryFileData = {
      plugins: defaultPlugins(new Date().toISOString()),
      deployments: [],
      skillOverrides: {},
    };
    await writeLocalData(seeded);
    return seeded;
  }
}

async function writeLocalData(data: LibraryFileData): Promise<void> {
  const filePath = getFilePath();
  if (!filePath) {
    g.__unriftLibraryMemory = data;
    return;
  }
  await mkdir(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await rename(tmp, filePath);
}

function rowToDeployment(r: Record<string, unknown>): DeploymentRecord {
  return {
    id: String(r.id),
    artifactKind: r.artifact_kind === "plugin" ? "plugin" : "skill",
    artifactId: String(r.artifact_id),
    hostId: String(r.host_id),
    deliveryMethod: String(r.delivery_method) as DeploymentRecord["deliveryMethod"],
    status: String(r.status) as DeploymentRecord["status"],
    deployedVersion: String(r.deployed_version),
    contentHash: String(r.content_hash ?? ""),
    lastError: r.last_error ? String(r.last_error) : null,
    lastSyncedAt: new Date(String(r.last_synced_at)).toISOString(),
    verifiedAt: r.verified_at ? new Date(String(r.verified_at)).toISOString() : null,
  };
}

function rowToPluginRaw(r: Record<string, unknown>): Omit<PluginRecord, "isCreated" | "deployments"> {
  const dist = (r.distribution_json ?? {}) as Partial<DistributionPolicy>;
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    shortDescription: String(r.short_description ?? ""),
    documentation: String(r.documentation ?? ""),
    version: String(r.version ?? "1.0.0"),
    origin: String(r.origin ?? "imported") as ArtifactOrigin,
    publisher: String(r.publisher ?? ""),
    sourceUrl: r.source_url ? String(r.source_url) : null,
    creatorIdentity: r.creator_identity ? String(r.creator_identity) : null,
    packageRef: r.package_ref ? String(r.package_ref) : null,
    pluginType: String(r.plugin_type ?? "mcp") as PluginType,
    runtimeMode: String(r.runtime_mode ?? "local") as PluginRuntimeMode,
    supportedHosts: Array.isArray(r.supported_hosts) ? r.supported_hosts.map(String) : [],
    supportedOs: Array.isArray(r.supported_os) ? r.supported_os.map(String) : [],
    requiredPermissions: Array.isArray(r.required_perms) ? r.required_perms.map(String) : [],
    dependencies: Array.isArray(r.dependencies) ? r.dependencies.map(String) : [],
    associatedSkillIds: Array.isArray(r.associated_skills) ? r.associated_skills.map(String) : [],
    capabilities: Array.isArray(r.capabilities) ? r.capabilities.map(String) : [],
    distribution: {
      scope: dist.scope ?? "all_coding_ais",
      assignedHosts: Array.isArray(dist.assignedHosts) ? dist.assignedHosts.map(String) : [],
      projectIds: Array.isArray(dist.projectIds) ? dist.projectIds.map(String) : undefined,
      requireApprovalForExecution: Boolean(dist.requireApprovalForExecution),
    },
    enabled: Boolean(r.enabled),
    lifecycleState: String(r.lifecycle_state ?? "available") as PluginLifecycleState,
    verification: String(r.verification ?? "unverified") as PluginRecord["verification"],
    updateAvailable: r.update_available ? String(r.update_available) : null,
    contentHash: String(r.content_hash ?? ""),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

/**
 * Determine which host IDs currently have an active connection/enrollment in UNRIFT Cloud.
 */
async function getConnectedHostIds(): Promise<Set<string>> {
  const connected = new Set<string>();
  try {
    const { getConnectionsStore } = await import("@/lib/connections/store");
    const conns = await getConnectionsStore().listConnections();
    for (const c of conns) {
      if (
        (c.status === "connected" || c.status === "authorized" || c.status === "available" || c.status === "running") &&
        c.hostId
      ) {
        connected.add(c.hostId.toLowerCase());
      }
    }
  } catch {
    // Connections store unavailable — treat hosts as not currently connected (honest status)
  }
  return connected;
}

export async function listDeployments(
  artifactKind?: "skill" | "plugin",
  artifactId?: string,
): Promise<DeploymentRecord[]> {
  if (isPostgresConfigured()) {
    try {
      await ensurePgMigrated();
      const pool = getPgPool();
      const clauses = ["workspace_id = $1"];
      const params: unknown[] = [DEFAULT_WORKSPACE_ID];
      if (artifactKind) {
        params.push(artifactKind);
        clauses.push(`artifact_kind = $${params.length}`);
      }
      if (artifactId) {
        params.push(artifactId);
        clauses.push(`artifact_id = $${params.length}`);
      }
      const res = await pool.query(
        `SELECT * FROM library_deployments WHERE ${clauses.join(" AND ")} ORDER BY host_id ASC`,
        params,
      );
      return res.rows.map((r) => rowToDeployment(r as Record<string, unknown>));
    } catch {
      return [];
    }
  }
  const data = await readLocalData();
  return data.deployments.filter((d) => {
    if (artifactKind && d.artifactKind !== artifactKind) return false;
    if (artifactId && d.artifactId !== artifactId) return false;
    return true;
  });
}

export async function syncArtifactDeployments(params: {
  kind: "skill" | "plugin";
  id: string;
  version: string;
  contentHash: string;
  enabled: boolean;
  distribution: DistributionPolicy;
  compatibleHosts?: string[];
  requiresApproval?: boolean;
}): Promise<DeploymentRecord[]> {
  const now = new Date().toISOString();
  const targets = resolveHostTargets(params.distribution, params.compatibleHosts);
  const connectedHosts = await getConnectedHostIds();

  const records: DeploymentRecord[] = [];
  for (const host of targets) {
    const method = selectDeliveryMethod(host, params.kind);
    const status = computeHonestDeploymentStatus({
      enabled: params.enabled,
      kind: params.kind,
      host,
      isConnectedHost: connectedHosts.has(host.id),
      requiresApproval: params.requiresApproval,
    });
    records.push({
      id: `dep_${params.kind}_${params.id}_${host.id}`,
      artifactKind: params.kind,
      artifactId: params.id,
      hostId: host.id,
      deliveryMethod: method,
      status,
      deployedVersion: params.version,
      contentHash: params.contentHash,
      lastError: null,
      lastSyncedAt: now,
      verifiedAt: null,
    });
  }

  if (isPostgresConfigured()) {
    try {
      await ensurePgMigrated();
      const pool = getPgPool();
      const targetIds = records.map((r) => r.hostId);
      if (targetIds.length === 0) {
        await pool.query(
          `DELETE FROM library_deployments WHERE workspace_id = $1 AND artifact_kind = $2 AND artifact_id = $3`,
          [DEFAULT_WORKSPACE_ID, params.kind, params.id],
        );
      } else {
        await pool.query(
          `DELETE FROM library_deployments WHERE workspace_id = $1 AND artifact_kind = $2 AND artifact_id = $3 AND NOT (host_id = ANY($4::text[]))`,
          [DEFAULT_WORKSPACE_ID, params.kind, params.id, targetIds],
        );
      }
      for (const r of records) {
        await pool.query(
          `INSERT INTO library_deployments (id, workspace_id, artifact_kind, artifact_id, host_id, delivery_method, status, deployed_version, content_hash, last_error, last_synced_at, verified_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (workspace_id, artifact_kind, artifact_id, host_id)
           DO UPDATE SET
             delivery_method = EXCLUDED.delivery_method,
             status = CASE WHEN library_deployments.content_hash = EXCLUDED.content_hash AND library_deployments.status = 'verified' AND EXCLUDED.status <> 'disabled' THEN 'verified' ELSE EXCLUDED.status END,
             deployed_version = EXCLUDED.deployed_version,
             content_hash = EXCLUDED.content_hash,
             last_error = EXCLUDED.last_error,
             last_synced_at = EXCLUDED.last_synced_at`,
          [r.id, DEFAULT_WORKSPACE_ID, r.artifactKind, r.artifactId, r.hostId, r.deliveryMethod, r.status, r.deployedVersion, r.contentHash, r.lastError, r.lastSyncedAt, r.verifiedAt],
        );
      }
      return listDeployments(params.kind, params.id);
    } catch {
      return records;
    }
  }

  const data = await readLocalData();
  const kept = data.deployments.filter(
    (d) => !(d.artifactKind === params.kind && d.artifactId === params.id),
  );
  data.deployments = [...kept, ...records];
  await writeLocalData(data);
  return records;
}

/* ==================== SKILLS (Canonical WorkspaceStore) ==================== */

function enrichSkillItem(
  item: IntelligenceItem,
  deployments: DeploymentRecord[],
  override?: Record<string, unknown>,
): EnrichedSkill {
  const merged: IntelligenceItem = override
    ? { ...item, metadata: { ...(item.metadata ?? {}), ...override } }
    : item;
  const meta = extractSkillMetadata(merged);
  return {
    id: item.id,
    title: item.title,
    content: item.content,
    scope: item.scope,
    projectId: item.projectId,
    tags: item.tags,
    verification: item.verification,
    provenance: item.provenance,
    supersedesId: item.supersedesId,
    supersededById: item.supersededById,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    meta,
    isCreated: isCreatedOrigin(meta.origin),
    deployments: deployments.filter((d) => d.artifactKind === "skill" && d.artifactId === item.id),
  };
}

export async function listEnrichedSkills(
  options?: { includeSuperseded?: boolean; createdOnly?: boolean },
  principal: Principal = OWNER_PRINCIPAL,
): Promise<EnrichedSkill[]> {
  const store = getWorkspaceStore();
  const [items, deployments, localData] = await Promise.all([
    store.listIntelligence(
      { kind: "skill", includeSuperseded: options?.includeSuperseded ?? false },
      principal,
    ),
    listDeployments("skill"),
    isPostgresConfigured() ? Promise.resolve(null) : readLocalData(),
  ]);

  const enriched = items.map((item) =>
    enrichSkillItem(item, deployments, localData?.skillOverrides[item.id]),
  );

  if (options?.createdOnly) {
    return enriched.filter((s) => s.isCreated);
  }
  return enriched;
}

export async function getEnrichedSkill(
  id: string,
  principal: Principal = OWNER_PRINCIPAL,
): Promise<EnrichedSkill | null> {
  // Archived skills remain available through explicit historical knowledge reads,
  // not through installable skill detail, direct export, or settings mutations.
  const skills = await listEnrichedSkills(undefined, principal);
  return skills.find((s) => s.id === id) ?? null;
}

export async function updateSkillOverride(
  id: string,
  patch: Partial<{
    shortDescription: string;
    author: string;
    sourceUrl: string | null;
    version: string;
    category: string;
    enabled: boolean;
    origin: ArtifactOrigin;
    compatibility: string[];
    dependencies: string[];
    associatedPluginIds: string[];
    distribution: DistributionPolicy;
  }>,
  principal: Principal = OWNER_PRINCIPAL,
): Promise<EnrichedSkill | null> {
  const skill = await getEnrichedSkill(id, principal);
  if (!skill) return null;

  const cleanPatch: Record<string, unknown> = { ...patch };
  if ("sourceUrl" in patch) cleanPatch.sourceUrl = sanitizeSourceUrl(patch.sourceUrl);

  if (!isPostgresConfigured()) {
    const data = await readLocalData();
    data.skillOverrides[id] = { ...(data.skillOverrides[id] ?? {}), ...cleanPatch };
    await writeLocalData(data);
  } else {
    // Store metadata update cleanly through canonical intelligence item
    const nextMeta = { ...skill.meta, ...cleanPatch };
    await getWorkspaceStore().supersedeIntelligence(
      id,
      {
        title: skill.title,
        content: skill.content,
        summary: String(nextMeta.shortDescription ?? skill.meta.shortDescription),
        verification: skill.verification === "superseded" ? "verified" : skill.verification,
      },
      principal,
    );
  }

  const nextEnabled = typeof patch.enabled === "boolean" ? patch.enabled : skill.meta.enabled;
  const nextDist = patch.distribution ?? skill.meta.distribution;
  const nextCompat = patch.compatibility ?? skill.meta.compatibility;
  const nextVersion = patch.version ?? skill.meta.version;

  await syncArtifactDeployments({
    kind: "skill",
    id,
    version: nextVersion,
    contentHash: skill.meta.contentHash,
    enabled: nextEnabled,
    distribution: nextDist,
    compatibleHosts: nextCompat,
  });

  return getEnrichedSkill(id, principal);
}

export async function createCanonicalSkill(
  input: {
    title: string;
    content: string;
    shortDescription?: string;
    category?: string;
    author?: string;
    sourceUrl?: string | null;
    version?: string;
    origin?: ArtifactOrigin;
    scope?: "global" | "project";
    projectId?: string | null;
    tags?: string[];
    compatibility?: string[];
    dependencies?: string[];
    associatedPluginIds?: string[];
    distribution?: DistributionPolicy;
  },
  principal: Principal = OWNER_PRINCIPAL,
): Promise<EnrichedSkill> {
  const title = input.title.trim();
  const content = input.content.trim();
  if (!title) throw new Error("Skill name is required.");
  if (!content) throw new Error("Skill instructions are required.");

  const summary = input.shortDescription?.trim() || deriveShortSummary(content);
  const origin: ArtifactOrigin = input.origin ?? "manual";
  const tags = Array.from(new Set([...(input.tags ?? []), input.category?.trim() || ""].filter(Boolean)));
  const store = getWorkspaceStore();

  const item = await store.createIntelligence(
    {
      kind: "skill",
      title,
      content,
      summary,
      scope: input.scope === "project" ? "project" : "global",
      projectId: input.projectId ?? null,
      tags,
      verification: "verified",
    },
    principal,
  );

  const metaOverride = {
    shortDescription: summary,
    origin,
    author: input.author?.trim() || (origin === "ai_created" ? principal.name : "Owner"),
    sourceUrl: sanitizeSourceUrl(input.sourceUrl),
    creatorIdentity: isCreatedOrigin(origin) ? principal.id : null,
    version: input.version?.trim() || "1.0.0",
    category: input.category?.trim() || "General",
    enabled: true,
    compatibility: input.compatibility ?? AI_HOST_REGISTRY.map((h) => h.id),
    dependencies: input.dependencies ?? [],
    associatedPluginIds: input.associatedPluginIds ?? [],
    distribution: input.distribution ?? { scope: "all_coding_ais", assignedHosts: [] },
    contentHash: sha256Content(content),
  };

  if (!isPostgresConfigured()) {
    const data = await readLocalData();
    data.skillOverrides[item.id] = metaOverride;
    await writeLocalData(data);
  }

  await syncArtifactDeployments({
    kind: "skill",
    id: item.id,
    version: metaOverride.version,
    contentHash: metaOverride.contentHash,
    enabled: true,
    distribution: metaOverride.distribution,
    compatibleHosts: metaOverride.compatibility,
  });

  const enriched = await getEnrichedSkill(item.id, principal);
  return enriched ?? enrichSkillItem(item, [], metaOverride);
}

/* ==================== PLUGINS (Canonical Registry) ==================== */

export async function listPlugins(options?: { createdOnly?: boolean }): Promise<PluginRecord[]> {
  let rawPlugins: Omit<PluginRecord, "isCreated" | "deployments">[] = [];
  let deployments: DeploymentRecord[] = [];

  if (isPostgresConfigured()) {
    try {
      await ensurePgMigrated();
      const pool = getPgPool();
      const [pRes, dRes] = await Promise.all([
        pool.query(`SELECT * FROM library_plugins WHERE workspace_id = $1 ORDER BY name ASC`, [DEFAULT_WORKSPACE_ID]),
        pool.query(`SELECT * FROM library_deployments WHERE workspace_id = $1 AND artifact_kind = 'plugin'`, [DEFAULT_WORKSPACE_ID]),
      ]);
      rawPlugins = pRes.rows.map((r) => rowToPluginRaw(r as Record<string, unknown>));
      deployments = dRes.rows.map((r) => rowToDeployment(r as Record<string, unknown>));
    } catch {
      const fallback = await readLocalData();
      rawPlugins = fallback.plugins;
      deployments = fallback.deployments;
    }
  } else {
    const data = await readLocalData();
    rawPlugins = data.plugins;
    deployments = data.deployments;
  }

  const hydrated = rawPlugins.map((p) => hydratePlugin(p, deployments)).sort((a, b) => a.name.localeCompare(b.name));
  return options?.createdOnly ? hydrated.filter((p) => p.isCreated) : hydrated;
}

export async function getPlugin(id: string): Promise<PluginRecord | null> {
  const all = await listPlugins();
  return all.find((p) => p.id === id || p.slug === id) ?? null;
}

export async function createPlugin(input: {
  name: string;
  shortDescription?: string;
  documentation?: string;
  version?: string;
  origin?: ArtifactOrigin;
  publisher?: string;
  sourceUrl?: string | null;
  creatorIdentity?: string | null;
  packageRef?: string | null;
  pluginType?: PluginType;
  runtimeMode?: PluginRuntimeMode;
  supportedHosts?: string[];
  supportedOs?: string[];
  requiredPermissions?: string[];
  dependencies?: string[];
  associatedSkillIds?: string[];
  capabilities?: string[];
  distribution?: DistributionPolicy;
}): Promise<PluginRecord> {
  const name = input.name.trim();
  if (!name) throw new Error("Plugin name is required.");
  const now = new Date().toISOString();
  const slug = slugify(name) || `plugin-${Date.now()}`;
  const id = `plg_${randomUUID().slice(0, 12)}`;
  const origin: ArtifactOrigin = input.origin ?? "manual";
  const record: Omit<PluginRecord, "isCreated" | "deployments"> = {
    id,
    slug,
    name,
    shortDescription: input.shortDescription?.trim() || "Connectable capability package for compatible AI assistants.",
    documentation: input.documentation?.trim() || `## ${name}\n\nRegistered in the canonical UNRIFT plugin library.`,
    version: input.version?.trim() || "1.0.0",
    origin,
    publisher: input.publisher?.trim() || (isCreatedOrigin(origin) ? "Custom" : "Third-party"),
    sourceUrl: sanitizeSourceUrl(input.sourceUrl),
    creatorIdentity: input.creatorIdentity ?? (isCreatedOrigin(origin) ? "Owner" : null),
    packageRef: sanitizePackageRef(input.packageRef),
    pluginType: input.pluginType ?? "mcp",
    runtimeMode: input.runtimeMode ?? "local",
    supportedHosts: input.supportedHosts?.length ? input.supportedHosts : ["cursor", "claude-code", "codex", "antigravity"],
    supportedOs: input.supportedOs?.length ? input.supportedOs : ["linux", "macos", "windows"],
    requiredPermissions: input.requiredPermissions ?? [],
    dependencies: input.dependencies ?? [],
    associatedSkillIds: input.associatedSkillIds ?? [],
    capabilities: input.capabilities ?? [],
    distribution: input.distribution ?? { scope: "selected_coding_ais", assignedHosts: ["cursor", "claude-code", "antigravity"], requireApprovalForExecution: true },
    enabled: true,
    lifecycleState: "available",
    verification: "unverified",
    updateAvailable: null,
    contentHash: sha256Content(`${slug}:${input.version ?? "1.0.0"}:${input.documentation ?? ""}`),
    createdAt: now,
    updatedAt: now,
  };

  if (isPostgresConfigured()) {
    await ensurePgMigrated();
    const pool = getPgPool();
    await pool.query(
      `INSERT INTO library_plugins (
        id, workspace_id, slug, name, short_description, documentation, version, origin, publisher,
        source_url, creator_identity, package_ref, plugin_type, runtime_mode, supported_hosts,
        supported_os, required_perms, dependencies, associated_skills, capabilities, distribution_json,
        enabled, lifecycle_state, verification, update_available, content_hash, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
      [
        record.id, DEFAULT_WORKSPACE_ID, record.slug, record.name, record.shortDescription,
        record.documentation, record.version, record.origin, record.publisher, record.sourceUrl,
        record.creatorIdentity, record.packageRef, record.pluginType, record.runtimeMode,
        JSON.stringify(record.supportedHosts), JSON.stringify(record.supportedOs),
        JSON.stringify(record.requiredPermissions), JSON.stringify(record.dependencies),
        JSON.stringify(record.associatedSkillIds), JSON.stringify(record.capabilities),
        JSON.stringify(record.distribution), record.enabled, record.lifecycleState,
        record.verification, record.updateAvailable, record.contentHash, record.createdAt, record.updatedAt,
      ],
    );
  } else {
    const data = await readLocalData();
    data.plugins.push(record);
    await writeLocalData(data);
  }

  const deployments = await syncArtifactDeployments({
    kind: "plugin",
    id: record.id,
    version: record.version,
    contentHash: record.contentHash,
    enabled: record.enabled,
    distribution: record.distribution,
    compatibleHosts: record.supportedHosts,
    requiresApproval: record.distribution.requireApprovalForExecution,
  });

  return hydratePlugin(record, deployments);
}

export async function updatePlugin(
  id: string,
  patch: Partial<{
    name: string;
    shortDescription: string;
    documentation: string;
    version: string;
    publisher: string;
    sourceUrl: string | null;
    enabled: boolean;
    lifecycleState: PluginLifecycleState;
    verification: PluginRecord["verification"];
    associatedSkillIds: string[];
    distribution: DistributionPolicy;
    supportedHosts: string[];
  }>,
): Promise<PluginRecord | null> {
  const existing = await getPlugin(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const next: Omit<PluginRecord, "isCreated" | "deployments"> = {
    id: existing.id,
    slug: existing.slug,
    name: patch.name?.trim() || existing.name,
    shortDescription: patch.shortDescription !== undefined ? patch.shortDescription.trim() : existing.shortDescription,
    documentation: patch.documentation !== undefined ? patch.documentation : existing.documentation,
    version: patch.version?.trim() || existing.version,
    origin: existing.origin,
    publisher: patch.publisher?.trim() || existing.publisher,
    sourceUrl: patch.sourceUrl !== undefined ? sanitizeSourceUrl(patch.sourceUrl) : existing.sourceUrl,
    creatorIdentity: existing.creatorIdentity,
    packageRef: existing.packageRef,
    pluginType: existing.pluginType,
    runtimeMode: existing.runtimeMode,
    supportedHosts: patch.supportedHosts ?? existing.supportedHosts,
    supportedOs: existing.supportedOs,
    requiredPermissions: existing.requiredPermissions,
    dependencies: existing.dependencies,
    associatedSkillIds: patch.associatedSkillIds ?? existing.associatedSkillIds,
    capabilities: existing.capabilities,
    distribution: patch.distribution ?? existing.distribution,
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : existing.enabled,
    lifecycleState: patch.lifecycleState ?? (patch.enabled === false ? "disabled" : existing.lifecycleState === "disabled" && patch.enabled === true ? "available" : existing.lifecycleState),
    verification: patch.verification ?? existing.verification,
    updateAvailable: existing.updateAvailable,
    contentHash: sha256Content(`${existing.slug}:${patch.version ?? existing.version}:${patch.documentation ?? existing.documentation}`),
    createdAt: existing.createdAt,
    updatedAt: now,
  };

  if (isPostgresConfigured()) {
    await ensurePgMigrated();
    const pool = getPgPool();
    await pool.query(
      `UPDATE library_plugins SET
        name=$2, short_description=$3, documentation=$4, version=$5, publisher=$6, source_url=$7,
        supported_hosts=$8, associated_skills=$9, distribution_json=$10, enabled=$11,
        lifecycle_state=$12, verification=$13, content_hash=$14, updated_at=$15
       WHERE id=$1 AND workspace_id=$16`,
      [
        next.id, next.name, next.shortDescription, next.documentation, next.version, next.publisher,
        next.sourceUrl, JSON.stringify(next.supportedHosts), JSON.stringify(next.associatedSkillIds),
        JSON.stringify(next.distribution), next.enabled, next.lifecycleState, next.verification,
        next.contentHash, next.updatedAt, DEFAULT_WORKSPACE_ID,
      ],
    );
  } else {
    const data = await readLocalData();
    const idx = data.plugins.findIndex((p) => p.id === existing.id);
    if (idx !== -1) data.plugins[idx] = next;
    await writeLocalData(data);
  }

  const deployments = await syncArtifactDeployments({
    kind: "plugin",
    id: next.id,
    version: next.version,
    contentHash: next.contentHash,
    enabled: next.enabled,
    distribution: next.distribution,
    compatibleHosts: next.supportedHosts,
    requiresApproval: next.distribution.requireApprovalForExecution,
  });

  return hydratePlugin(next, deployments);
}

export async function deletePlugin(id: string): Promise<boolean> {
  if (isPostgresConfigured()) {
    await ensurePgMigrated();
    const pool = getPgPool();
    await pool.query(
      `DELETE FROM library_deployments WHERE workspace_id = $1 AND artifact_kind = 'plugin' AND artifact_id = $2`,
      [DEFAULT_WORKSPACE_ID, id],
    );
    const res = await pool.query(
      `DELETE FROM library_plugins WHERE workspace_id = $1 AND id = $2`,
      [DEFAULT_WORKSPACE_ID, id],
    );
    return (res.rowCount ?? 0) > 0;
  }
  const data = await readLocalData();
  const before = data.plugins.length;
  data.plugins = data.plugins.filter((p) => p.id !== id);
  data.deployments = data.deployments.filter((d) => !(d.artifactKind === "plugin" && d.artifactId === id));
  await writeLocalData(data);
  return data.plugins.length < before;
}

/**
 * Synchronize every enabled global skill and plugin for a newly connected or existing AI host.
 * Idempotent: skips unchanged content hashes when already verified.
 */
export async function syncHostLibrary(hostId: string): Promise<{
  hostId: string;
  hostLabel: string;
  skillsSynced: number;
  pluginsSynced: number;
  deployments: DeploymentRecord[];
}> {
  const normalized = hostId.trim().toLowerCase();
  const host = getHostDescriptor(normalized);
  if (!host) throw new Error(`Unsupported host ID: ${hostId}`);

  const [skills, plugins] = await Promise.all([listEnrichedSkills(), listPlugins()]);
  let skillsSynced = 0;
  let pluginsSynced = 0;

  for (const s of skills) {
    const targets = resolveHostTargets(s.meta.distribution, s.meta.compatibility);
    if (targets.some((t) => t.id === host.id)) {
      await syncArtifactDeployments({
        kind: "skill",
        id: s.id,
        version: s.meta.version,
        contentHash: s.meta.contentHash,
        enabled: s.meta.enabled,
        distribution: s.meta.distribution,
        compatibleHosts: s.meta.compatibility,
      });
      skillsSynced += 1;
    }
  }

  for (const p of plugins) {
    const targets = resolveHostTargets(p.distribution, p.supportedHosts);
    if (targets.some((t) => t.id === host.id)) {
      await syncArtifactDeployments({
        kind: "plugin",
        id: p.id,
        version: p.version,
        contentHash: p.contentHash,
        enabled: p.enabled,
        distribution: p.distribution,
        compatibleHosts: p.supportedHosts,
        requiresApproval: p.distribution.requireApprovalForExecution,
      });
      pluginsSynced += 1;
    }
  }

  const allDeployments = await listDeployments();
  return {
    hostId: host.id,
    hostLabel: host.label,
    skillsSynced,
    pluginsSynced,
    deployments: allDeployments.filter((d) => d.hostId === host.id),
  };
}
