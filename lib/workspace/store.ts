import {nativeScope,NATIVE_KINDS} from "@/lib/storage/native-recovery";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PoolClient } from "pg";
import { pgWorkspaceTransaction as pgTransaction, pgTransaction as pgReadTransaction } from "@/lib/storage/pg";
import {
  DEFAULT_WORKSPACE_ID,
  pgCommitEntityTx,
  pgGetEntityById,
  pgGetWorkspaceMeta,
  pgListAudit,
  pgListEntitiesByTypes,
  pgListEvents,
  pgNextTaskNumberTx,
  pgPullSyncChanges,
  pgPushSyncChanges,
  pgRecordAuditStandalone,
  pgRecordAuditTx,
  pgResolveConflict,
  pgSearchEntities,
  type IncomingSyncChange,
} from "@/lib/storage/pg-sync-repo";
import {
  canonicalEntityType,
  extractBacklinkTargets,
  INTELLIGENCE_ENTITY_TYPES,
  isIntelligenceEntityType,
  normalizeIncomingEntity,
} from "@/lib/storage/entity-codec";
import {
  WORKSPACE_SCHEMA_VERSION,
  WorkspaceError,
  type ApprovalRequest,
  type ArtifactLocation,
  type ArtifactRecord,
  type AssistantRecord,
  type AssistantStatus,
  type AuditEntry,
  type AutomationRule,
  type Channel,
  type ChannelMessage,
  type Checkpoint,
  type DatabaseRecord,
  type DbPropertyDef,
  type DbViewDef,
  type EntityScope,
  type GlobalSearchResult,
  type Handoff,
  type IntelligenceItem,
  type IntelligenceKind,
  type KnowledgeDoc,
  type MessageKind,
  type Milestone,
  type Principal,
  type Priority,
  type Project,
  type ProjectChangesSince,
  type ProjectContextBundle,
  type ProjectDiscoveryMatch,
  type ProjectState,
  type RepoRef,
  type RulePrecedence,
  type StructuredDatabase,
  type SyncChange,
  type SyncConflict,
  type Task,
  type TaskStatus,
  type VerificationEvidence,
  type VerificationStatus,
  type WorkspaceEvent,
  type WorkspaceStateData,
} from "./types";
import {
  assertWorkspaceSync,
  assertProjectAccess,
  assertScope,
  estimateTokens,
  OWNER_PRINCIPAL,
  redactSecrets,
  sanitizePathOrUrl,
  sha256Hex,
  slugify,
} from "./security";

const DEFAULT_LEASE_MS = 30 * 60 * 1000;
const MAX_AUDIT_ENTRIES = 5000;
const MAX_EVENTS = 2000;


export function emptyWorkspaceState(): WorkspaceStateData {
  const now = new Date().toISOString();
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    syncSeq: 0,
    historyAvailableFrom: 0,
    taskCounters: {},
    projects: [],
    milestones: [],
    tasks: [],
    docs: [],
    intelligence: [],
    databases: [],
    channels: [
      {
        id: "chn_general",
        slug: "general",
        name: "general",
        description: "Workspace-wide coordination, handoffs, and system events.",
        kind: "general",
        projectId: null,
        unreadCount: 0,
        createdAt: now,
        updatedAt: now,
      },
    ],
    messages: [],
    checkpoints: [],
    handoffs: [],
    assistants: [],
    approvals: [],
    automations: [],
    artifacts: [],
    auditLog: [],
    syncChanges: [],
    syncConflicts: [],
    events: [],
    savedSearches: [],
    updatedAt: now,
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

export function extractMarkdownSection(
  content: string,
  headingQuery: string,
): { heading: string; level: number; body: string; startLine: number; endLine: number } | null {
  const target = headingQuery.trim().toLowerCase();
  if (!target) return null;
  const lines = content.split("\n");
  let startLine = -1;
  let level = 0;
  let heading = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (!m) continue;
    const hLevel = m[1]!.length;
    const hText = m[2]!.trim();
    if (startLine === -1) {
      if (hText.toLowerCase() === target || hText.toLowerCase().includes(target)) {
        startLine = i;
        level = hLevel;
        heading = hText;
      }
    } else if (hLevel <= level) {
      return {
        heading,
        level,
        body: lines.slice(startLine + 1, i).join("\n").trim(),
        startLine,
        endLine: i,
      };
    }
  }
  if (startLine === -1) return null;
  return {
    heading,
    level,
    body: lines.slice(startLine + 1).join("\n").trim(),
    startLine,
    endLine: lines.length,
  };
}

export function patchMarkdownSectionContent(
  content: string,
  headingQuery: string,
  replacementBody: string,
): string {
  const sec = extractMarkdownSection(content, headingQuery);
  if (!sec) {
    throw new WorkspaceError("NOT_FOUND", `Section heading not found: ${headingQuery}`, 404);
  }
  const lines = content.split("\n");
  const before = lines.slice(0, sec.startLine + 1);
  const after = lines.slice(sec.endLine);
  const patched = [...before, "", replacementBody.trim(), "", ...after];
  return patched.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Safe, eval-free evaluator for database rollup and formula properties. */
export function evaluateComputedRecordValues(
  db: StructuredDatabase,
  record: DatabaseRecord,
  allDbs: StructuredDatabase[],
): Record<string, string | number | boolean | string[] | null> {
  const out: Record<string, string | number | boolean | string[] | null> = { ...record.values };

  // 1. Evaluate rollups
  for (const prop of db.properties) {
    if (prop.type !== "rollup" || !prop.rollupRelationPropertyId) continue;
    const relProp = db.properties.find((p) => p.id === prop.rollupRelationPropertyId);
    const targetDb = relProp?.relationDbId ? allDbs.find((d) => d.id === relProp.relationDbId) : null;
    const rawIds = out[prop.rollupRelationPropertyId];
    const ids = Array.isArray(rawIds) ? rawIds : typeof rawIds === "string" && rawIds ? [rawIds] : [];
    const matchedRecords = targetDb ? targetDb.records.filter((r) => ids.includes(r.id)) : [];
    const agg = prop.rollupAggregation ?? "count";
    if (agg === "count") {
      out[prop.id] = matchedRecords.length;
    } else if (prop.rollupTargetPropertyId) {
      const vals = matchedRecords.map((r) => r.values[prop.rollupTargetPropertyId!]);
      if (agg === "list") {
        out[prop.id] = vals.filter((v) => v !== null && v !== undefined).map(String);
      } else {
        const nums = vals.map((v) => Number(v)).filter((n) => Number.isFinite(n));
        if (agg === "sum") out[prop.id] = nums.reduce((a, b) => a + b, 0);
        else if (agg === "avg") out[prop.id] = nums.length ? Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2)) : 0;
      }
    } else {
      out[prop.id] = matchedRecords.length;
    }
  }

  // 2. Evaluate safe formulas (supports prop(id), sum(a,b), multiply(a,b), concat(a,b), len(a), simple a+b / a*b / a-b)
  for (const prop of db.properties) {
    if (prop.type !== "formula" || !prop.formulaExpression?.trim()) continue;
    const expr = prop.formulaExpression.trim();
    const numVal = (key: string): number => {
      const k = key.trim();
      if (/^-?\d+(\.\d+)?$/.test(k)) return Number(k);
      const raw = out[k];
      if (typeof raw === "number") return raw;
      if (typeof raw === "boolean") return raw ? 1 : 0;
      if (Array.isArray(raw)) return raw.length;
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    };
    const strVal = (key: string): string => {
      const k = key.trim();
      if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
        return k.slice(1, -1);
      }
      const raw = out[k];
      if (raw === null || raw === undefined) return "";
      return Array.isArray(raw) ? raw.join(", ") : String(raw);
    };

    const fnMatch = expr.match(/^([a-z_]+)\((.*)\)$/i);
    if (fnMatch) {
      const fn = fnMatch[1]!.toLowerCase();
      const args = fnMatch[2]!.split(",").map((s) => s.trim()).filter(Boolean);
      if (fn === "sum") out[prop.id] = Number(args.reduce((acc, a) => acc + numVal(a), 0).toFixed(2));
      else if (fn === "multiply" || fn === "mul") out[prop.id] = Number(args.reduce((acc, a) => acc * numVal(a), 1).toFixed(2));
      else if (fn === "len" || fn === "count") out[prop.id] = args.length ? numVal(args[0]!) : 0;
      else if (fn === "concat") out[prop.id] = args.map(strVal).join("");
      else if (fn === "upper") out[prop.id] = args.map(strVal).join("").toUpperCase();
      else out[prop.id] = strVal(args[0] ?? "");
      continue;
    }

    const binMatch = expr.match(/^([a-zA-Z0-9_.-]+)\s*([+\-*/])\s*([a-zA-Z0-9_.-]+)$/);
    if (binMatch) {
      const a = numVal(binMatch[1]!);
      const op = binMatch[2]!;
      const b = numVal(binMatch[3]!);
      if (op === "+") out[prop.id] = Number((a + b).toFixed(2));
      else if (op === "-") out[prop.id] = Number((a - b).toFixed(2));
      else if (op === "*") out[prop.id] = Number((a * b).toFixed(2));
      else if (op === "/") out[prop.id] = b !== 0 ? Number((a / b).toFixed(2)) : 0;
      continue;
    }

    out[prop.id] = strVal(expr);
  }

  return out;
}

export interface WorkspaceStoreOptions {
  /** If null, operates in PostgreSQL (mode="postgres") or strictly in memory (mode="memory"). */
  filePath: string | null;
  mode: "postgres" | "file" | "memory" | "ephemeral";
  label?: string;
}

export interface SnapshotEnvelope {
  format: "unrift-workspace-snapshot";
  schemaVersion: number;
  createdAt: string;
  checksum: string;
  data: WorkspaceStateData;
}

export class WorkspaceStore {
  readonly mode: "postgres" | "file" | "memory" | "ephemeral";
  readonly label: string;
  private readonly filePath: string | null;
  private data: WorkspaceStateData;
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private lastLoadError: string | null = null;

  constructor(options: WorkspaceStoreOptions) {
    this.filePath = options.filePath;
    this.mode = options.mode;
    this.label =
      options.label ??
      (options.mode === "postgres"
        ? "Durable PostgreSQL storage"
        : options.filePath
          ? "Local durable store"
          : "In-memory store");
    this.data = emptyWorkspaceState();
  }

  private get isPg(): boolean {
    return this.mode === "postgres";
  }

  async init(): Promise<void> {
    if (this.isPg) {
      this.initialized = true;
      return;
    }
    if (this.initialized) return;
    if (this.filePath) {
      try {
        const raw = await readFile(this.filePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<WorkspaceStateData>;
        this.data = this.migrate(parsed);
        this.lastLoadError = null;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "ENOENT") {
          this.data = emptyWorkspaceState();
          await this.persist();
        } else {
          this.lastLoadError = err instanceof Error ? err.message : "Failed to load workspace store";
          throw new WorkspaceError("STORAGE_ERROR", this.lastLoadError, 500);
        }
      }
    }
    this.initialized = true;
  }

  private migrate(raw: Partial<WorkspaceStateData>): WorkspaceStateData {
    const base = emptyWorkspaceState();
    return {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      syncSeq: typeof raw.syncSeq === "number" ? raw.syncSeq : 0,
      taskCounters: raw.taskCounters && typeof raw.taskCounters === "object" ? { ...raw.taskCounters } : {},
      projects: Array.isArray(raw.projects) ? raw.projects : [],
      milestones: Array.isArray(raw.milestones) ? raw.milestones : [],
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      docs: Array.isArray(raw.docs) ? raw.docs : [],
      intelligence: Array.isArray(raw.intelligence) ? raw.intelligence : [],
      databases: Array.isArray(raw.databases) ? raw.databases : [],
      channels: Array.isArray(raw.channels) && raw.channels.length ? raw.channels : base.channels,
      messages: Array.isArray(raw.messages) ? raw.messages : [],
      checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints : [],
      handoffs: Array.isArray(raw.handoffs) ? raw.handoffs : [],
      assistants: Array.isArray(raw.assistants) ? raw.assistants : [],
      approvals: Array.isArray(raw.approvals) ? raw.approvals : [],
      automations: Array.isArray(raw.automations) ? raw.automations : [],
      artifacts: Array.isArray(raw.artifacts) ? raw.artifacts : [],
      auditLog: Array.isArray(raw.auditLog) ? raw.auditLog : [],
      historyAvailableFrom: raw.historyAvailableFrom ?? (raw.syncChanges?.length === 5000 ? Math.max(0,raw.syncChanges[0]!.seq-1) : 0),
      syncChanges: Array.isArray(raw.syncChanges) ? raw.syncChanges : [],
      syncConflicts: Array.isArray(raw.syncConflicts) ? raw.syncConflicts : [],
      events: Array.isArray(raw.events) ? raw.events : [],
      savedSearches: Array.isArray(raw.savedSearches) ? raw.savedSearches : [],
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt,
    };
  }

  private async persist(): Promise<void> {
    if (this.isPg || !this.filePath) return;
    const target = this.filePath;
    const snapshot = JSON.stringify(this.data);
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(target), { recursive: true });
      const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(tmp, snapshot, { encoding: "utf8", mode: 0o600 });
      await rename(tmp, target);
    });
    await this.writeQueue;
  }

  private recordAudit(
    principal: Principal,
    action: string,
    resourceType: string,
    resourceId: string,
    projectId: string | null,
    outcome: AuditEntry["outcome"],
    detail: string,
    correlationId?: string,
  ): void {
    this.data.auditLog.unshift({
      id: makeId("aud"),
      correlationId: correlationId ?? randomUUID(),
      actorId: principal.id,
      actorName: principal.name,
      action,
      resourceType,
      resourceId,
      projectId,
      outcome,
      detail: redactSecrets(detail).slice(0, 600),
      at: nowIso(),
    });
    if (this.data.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.data.auditLog.length = MAX_AUDIT_ENTRIES;
    }
  }

  private recordSyncAndEvent(
    entityType: string,
    entityId: string,
    projectId: string | null,
    op: "upsert" | "delete",
    version: number,
    payload: unknown,
    eventType: string,
    actorId: string,
    deviceId = "cloud",
  ): void {
    const at = nowIso();
    this.data.syncSeq += 1;
    const change: SyncChange = {
      seq: this.data.syncSeq,
      entityType: canonicalEntityType(entityType, (payload && typeof payload === "object" ? payload : undefined) as Record<string, unknown> | undefined),
      entityId,
      projectId,
      op,
      version,
      deviceId,
      payload,
      at,
    };
    this.data.syncChanges.push(change);
    // A restore cursor must remain usable after long offline periods.
    this.data.events.unshift({
      id: `evt_${this.data.syncSeq}`,
      type: eventType,
      projectId,
      actorId,
      payload: { entityType: change.entityType, entityId, version, op },
      at,
    });
    if (this.data.events.length > MAX_EVENTS) {
      this.data.events.length = MAX_EVENTS;
    }
    this.data.updatedAt = at;

    // Trigger matching automations (bounded depth = 1 to prevent recursion loops).
    for (const rule of this.data.automations) {
      if (!rule.enabled || rule.eventType !== eventType) continue;
      rule.lastRunAt = at;
      rule.runCount += 1;
      if (rule.actionType === "channel_message" && rule.target) {
        const ch = this.data.channels.find((c) => c.id === rule.target || c.slug === rule.target);
        if (ch) {
          this.data.messages.push({
            id: makeId("msg"),
            channelId: ch.id,
            threadRootId: null,
            authorId: "automation",
            authorName: rule.name,
            authorType: "automation",
            kind: "system",
            body: `Event \`${eventType}\` triggered for \`${change.entityType}:${entityId}\`.`,
            mentions: [],
            pinned: false,
            saved: false,
            clientEventId: `auto_${rule.id}_${this.data.syncSeq}`,
            linkedProjectId: projectId,
            linkedTaskId: change.entityType === "task" ? entityId : null,
            linkedKnowledgeId: null,
            promotedTo: null,
            editedAt: null,
            deletedAt: null,
            createdAt: at,
          });
          ch.updatedAt = at;
        }
      }
    }
  }

  private async pgTriggerAutomationsTx(
    client: PoolClient,
    eventType: string,
    entityType: string,
    entityId: string,
    projectId: string | null,
    seq: number,
  ): Promise<void> {
    const autoRows = await pgListEntitiesByTypes<AutomationRule>({
      entityTypes: ["automation"],
      client,
      limit: 100,
    });
    const matching = autoRows.map((r) => r.payload).filter((r) => r.enabled && r.eventType === eventType);
    if (!matching.length) return;
    const channels = (
      await pgListEntitiesByTypes<Channel>({ entityTypes: ["channel"], client, limit: 200 })
    ).map((r) => r.payload);
    const at = nowIso();
    for (const rule of matching) {
      const updatedRule: AutomationRule = {
        ...rule,
        lastRunAt: at,
        runCount: (rule.runCount ?? 0) + 1,
        updatedAt: at,
      };
      await pgCommitEntityTx(client, {
        entityType: "automation",
        entityId: rule.id,
        projectId: null,
        op: "upsert",
        version: updatedRule.runCount + 1,
        payload: updatedRule as unknown as Record<string, unknown>,
      });
      if (rule.actionType === "channel_message" && rule.target) {
        const ch = channels.find((c) => c.id === rule.target || c.slug === rule.target);
        if (ch) {
          const msg: ChannelMessage = {
            id: makeId("msg"),
            channelId: ch.id,
            threadRootId: null,
            authorId: "automation",
            authorName: rule.name,
            authorType: "automation",
            kind: "system",
            body: `Event \`${eventType}\` triggered for \`${entityType}:${entityId}\`.`,
            mentions: [],
            pinned: false,
            saved: false,
            clientEventId: `auto_${rule.id}_${seq}`,
            linkedProjectId: projectId,
            linkedTaskId: entityType === "task" ? entityId : null,
            linkedKnowledgeId: null,
            promotedTo: null,
            editedAt: null,
            deletedAt: null,
            createdAt: at,
          };
          await pgCommitEntityTx(client, {
            entityType: "message",
            entityId: msg.id,
            projectId,
            op: "upsert",
            version: 1,
            payload: msg as unknown as Record<string, unknown>,
          });
        }
      }
    }
  }

  async health() {
    if (this.isPg) {
      const meta = await pgGetWorkspaceMeta();
      return {
        status: "healthy" as const,
        mode: this.mode,
        label: this.label,
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        syncSeq: meta.syncSeq,
        counts: meta.counts,
        updatedAt: meta.updatedAt,
        error: null,
      };
    }
    await this.init();
    return {
      status: this.lastLoadError ? ("degraded" as const) : ("healthy" as const),
      mode: this.mode,
      label: this.label,
      schemaVersion: this.data.schemaVersion,
      syncSeq: this.data.syncSeq,
      counts: {
        projects: this.data.projects.filter((p) => !p.deletedAt).length,
        tasks: this.data.tasks.length,
        docs: this.data.docs.length,
        intelligence: this.data.intelligence.length,
        databases: this.data.databases.length,
        channels: this.data.channels.length,
        messages: this.data.messages.filter((m) => !m.deletedAt).length,
        checkpoints: this.data.checkpoints.length,
        handoffs: this.data.handoffs.length,
        assistants: this.data.assistants.length,
        pendingApprovals: this.data.approvals.filter((a) => a.status === "pending").length,
        conflicts: this.data.syncConflicts.filter((c) => !c.resolved && !c.duplicateOf).length,
      },
      updatedAt: this.data.updatedAt,
      error: this.lastLoadError,
    };
  }

  // -------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------
  async listProjects(principal: Principal = OWNER_PRINCIPAL, includeArchived = false): Promise<Project[]> {
    if (this.isPg) {
      const rows = await pgListEntitiesByTypes<Project>({ entityTypes: ["project"] });
      return rows
        .map((r) => r.payload)
        .filter((p) => !p.deletedAt)
        .filter((p) => includeArchived || !p.archived)
        .filter((p) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(p.id))
        .sort((a, b) => Number(b.favorite) - Number(a.favorite) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
    await this.init();
    return this.data.projects
      .filter((p) => !p.deletedAt)
      .filter((p) => includeArchived || !p.archived)
      .filter((p) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(p.id))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async getProject(idOrSlug: string, principal: Principal = OWNER_PRINCIPAL): Promise<Project> {
    if (this.isPg) {
      const direct = await pgGetEntityById<Project>("project", idOrSlug);
      let project = direct?.payload && !direct.payload.deletedAt ? direct.payload : null;
      if (!project) {
        const all = await pgListEntitiesByTypes<Project>({ entityTypes: ["project"] });
        project = all.map((r) => r.payload).find((p) => !p.deletedAt && (p.id === idOrSlug || p.slug === idOrSlug)) ?? null;
      }
      if (!project) throw new WorkspaceError("NOT_FOUND", `Project not found: ${idOrSlug}`, 404);
      assertProjectAccess(principal, project.id);
      return project;
    }
    await this.init();
    const project = this.data.projects.find((p) => !p.deletedAt && (p.id === idOrSlug || p.slug === idOrSlug));
    if (!project) throw new WorkspaceError("NOT_FOUND", `Project not found: ${idOrSlug}`, 404);
    assertProjectAccess(principal, project.id);
    return project;
  }

  async createProject(
    input: {
      name: string;
      description?: string;
      objective?: string;
      requirements?: string[];
      specifications?: string;
      priority?: Priority;
      owner?: string;
      tags?: string[];
      rules?: string[];
      preferences?: string[];
      repoRefs?: RepoRef[];
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Project> {
    assertScope(principal, "project:write");
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Project name is required", 400);
    const slug = slugify(name);

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const existing = await pgListEntitiesByTypes<Project>({ entityTypes: ["project"], client });
        const dup = existing.map((r) => r.payload).find((p) => !p.deletedAt && p.slug === slug);
        if (dup) {
          throw new WorkspaceError("CONFLICT", `A project named "${dup.name}" already exists`, 409, {
            existingId: dup.id,
          });
        }
        const at = nowIso();
        const project: Project = {
          id: makeId("prj"),
          slug,
          name,
          description: (input.description ?? "").trim(),
          objective: (input.objective ?? "").trim(),
          requirements: (input.requirements ?? []).map((r) => r.trim()).filter(Boolean),
          specifications: (input.specifications ?? "").trim(),
          status: "active",
          priority: input.priority ?? "medium",
          owner: input.owner?.trim() || principal.name,
          assignedAssistantIds: [],
          tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
          rules: (input.rules ?? []).map((r) => r.trim()).filter(Boolean),
          preferences: (input.preferences ?? []).map((p) => p.trim()).filter(Boolean),
          repoRefs: input.repoRefs ?? [],
          favorite: false,
          archived: false,
          deletedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        const ch: Channel = {
          id: makeId("chn"),
          slug: `prj-${project.slug}`,
          name: project.slug,
          description: `Coordination channel for ${project.name}.`,
          kind: "project",
          projectId: project.id,
          unreadCount: 0,
          createdAt: at,
          updatedAt: at,
        };
        const { seq } = await pgCommitEntityTx(client, {
          entityType: "project",
          entityId: project.id,
          projectId: project.id,
          op: "upsert",
          version: 1,
          payload: project as unknown as Record<string, unknown>,
          eventType: "project.created",
          principal,
          auditAction: "project.create",
          auditDetail: `Created project ${project.name}`,
        });
        await pgCommitEntityTx(client, {
          entityType: "channel",
          entityId: ch.id,
          projectId: project.id,
          op: "upsert",
          version: 1,
          payload: ch as unknown as Record<string, unknown>,
        });
        await this.pgTriggerAutomationsTx(client, "project.created", "project", project.id, project.id, seq);
        return project;
      });
    }

    await this.init();
    const dup = this.data.projects.find((p) => !p.deletedAt && p.slug === slug);
    if (dup) {
      throw new WorkspaceError("CONFLICT", `A project named "${dup.name}" already exists`, 409, {
        existingId: dup.id,
      });
    }
    const at = nowIso();
    const project: Project = {
      id: makeId("prj"),
      slug,
      name,
      description: (input.description ?? "").trim(),
      objective: (input.objective ?? "").trim(),
      requirements: (input.requirements ?? []).map((r) => r.trim()).filter(Boolean),
      specifications: (input.specifications ?? "").trim(),
      status: "active",
      priority: input.priority ?? "medium",
      owner: input.owner?.trim() || principal.name,
      assignedAssistantIds: [],
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      rules: (input.rules ?? []).map((r) => r.trim()).filter(Boolean),
      preferences: (input.preferences ?? []).map((p) => p.trim()).filter(Boolean),
      repoRefs: input.repoRefs ?? [],
      favorite: false,
      archived: false,
      deletedAt: null,
      version: 1,
      createdAt: at,
      updatedAt: at,
    };
    this.data.projects.push(project);
    this.data.taskCounters[project.id] = 0;
    this.data.channels.push({
      id: makeId("chn"),
      slug: `prj-${project.slug}`,
      name: project.slug,
      description: `Coordination channel for ${project.name}.`,
      kind: "project",
      projectId: project.id,
      unreadCount: 0,
      createdAt: at,
      updatedAt: at,
    });
    this.recordSyncAndEvent("project", project.id, project.id, "upsert", 1, project, "project.created", principal.id);
    this.recordAudit(principal, "project.create", "project", project.id, project.id, "ok", `Created project ${project.name}`);
    await this.persist();
    return project;
  }

  async updateProject(
    id: string,
    patch: Partial<
      Pick<
        Project,
        | "name"
        | "description"
        | "objective"
        | "requirements"
        | "specifications"
        | "status"
        | "priority"
        | "tags"
        | "rules"
        | "preferences"
        | "repoRefs"
        | "favorite"
        | "archived"
        | "assignedAssistantIds"
      >
    > & { expectedVersion?: number },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Project> {
    assertScope(principal, "project:write");
    const applyPatch = (project: Project): Project => {
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== project.version) {
        throw new WorkspaceError("CONFLICT", "Project was modified by another request", 409, {
          currentVersion: project.version,
        });
      }
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name) throw new WorkspaceError("VALIDATION", "Project name cannot be empty", 400);
        project.name = name;
      }
      if (patch.description !== undefined) project.description = patch.description.trim();
      if (patch.objective !== undefined) project.objective = patch.objective.trim();
      if (patch.requirements !== undefined) project.requirements = patch.requirements.map((r) => r.trim()).filter(Boolean);
      if (patch.specifications !== undefined) project.specifications = patch.specifications;
      if (patch.status !== undefined) project.status = patch.status;
      if (patch.priority !== undefined) project.priority = patch.priority;
      if (patch.tags !== undefined) project.tags = patch.tags;
      if (patch.rules !== undefined) project.rules = patch.rules;
      if (patch.preferences !== undefined) project.preferences = patch.preferences;
      if (patch.repoRefs !== undefined) project.repoRefs = patch.repoRefs;
      if (patch.favorite !== undefined) project.favorite = patch.favorite;
      if (patch.archived !== undefined) {
        project.archived = patch.archived;
        project.status = patch.archived ? "archived" : "active";
      }
      if (patch.assignedAssistantIds !== undefined) project.assignedAssistantIds = patch.assignedAssistantIds;
      project.version += 1;
      project.updatedAt = nowIso();
      return project;
    };

    if (this.isPg) {
      const target = await this.getProject(id, principal);
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<Project>("project", target.id, { client, forUpdate: true });
        if (!row || row.payload.deletedAt) throw new WorkspaceError("NOT_FOUND", `Project not found: ${id}`, 404);
        const project = applyPatch(structuredClone(row.payload));
        const { seq } = await pgCommitEntityTx(client, {
          entityType: "project",
          entityId: project.id,
          projectId: project.id,
          op: "upsert",
          version: project.version,
          payload: project as unknown as Record<string, unknown>,
          eventType: "project.updated",
          principal,
          auditAction: "project.update",
          auditDetail: `Updated project ${project.name} (v${project.version})`,
        });
        await this.pgTriggerAutomationsTx(client, "project.updated", "project", project.id, project.id, seq);
        return project;
      });
    }

    await this.init();
    const project = await this.getProject(id, principal);
    applyPatch(project);
    this.recordSyncAndEvent("project", project.id, project.id, "upsert", project.version, project, "project.updated", principal.id);
    this.recordAudit(principal, "project.update", "project", project.id, project.id, "ok", `Updated project ${project.name} (v${project.version})`);
    await this.persist();
    return project;
  }

  async deleteProject(id: string, principal: Principal = OWNER_PRINCIPAL): Promise<Project> {
    assertScope(principal, "project:delete");
    if (this.isPg) {
      const target = await this.getProject(id, principal);
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<Project>("project", target.id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Project not found: ${id}`, 404);
        const project = structuredClone(row.payload);
        project.deletedAt = nowIso();
        project.status = "archived";
        project.archived = true;
        project.version += 1;
        project.updatedAt = project.deletedAt;
        await pgCommitEntityTx(client, {
          entityType: "project",
          entityId: project.id,
          projectId: project.id,
          op: "delete",
          version: project.version,
          payload: { id: project.id, deletedAt: project.deletedAt },
          eventType: "project.deleted",
          principal,
          auditAction: "project.delete",
          auditDetail: `Soft-deleted project ${project.name}`,
        });
        return project;
      });
    }

    await this.init();
    const project = await this.getProject(id, principal);
    project.deletedAt = nowIso();
    project.status = "archived";
    project.archived = true;
    project.version += 1;
    project.updatedAt = project.deletedAt;
    this.recordSyncAndEvent("project", project.id, project.id, "delete", project.version, { id: project.id }, "project.deleted", principal.id);
    this.recordAudit(principal, "project.delete", "project", project.id, project.id, "ok", `Soft-deleted project ${project.name}`);
    await this.persist();
    return project;
  }

  /**
   * AI-native project discovery: locates matching projects by natural language, ID/slug,
   * repository URL, local workspace path, or active task titles, returning ranked disambiguation matches.
   */
  async discoverProjects(
    input: { query?: string; repoUrl?: string; workspacePath?: string; limit?: number } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ matches: ProjectDiscoveryMatch[]; ambiguous: boolean; recommendedProjectId: string | null }> {
    const [projects, tasks, handoffs] = await Promise.all([
      this.listProjects(principal, false),
      this.listTasks({}, principal),
      this.listHandoffs(undefined, principal),
    ]);
    const q = (input.query ?? "").trim().toLowerCase();
    const qTokens = q.split(/\s+/).filter((t) => t.length >= 2);
    const repoUrl = (input.repoUrl ?? "").trim().toLowerCase();
    const wsPath = (input.workspacePath ?? "").trim().toLowerCase();

    const scored: ProjectDiscoveryMatch[] = [];
    for (const p of projects) {
      let score = 0;
      const reasons: string[] = [];
      const pTasks = tasks.filter((t) => t.projectId === p.id && !["done", "verified", "cancelled"].includes(t.status));
      const pHandoff = handoffs.find((h) => h.projectId === p.id) ?? null;

      if (repoUrl) {
        if (p.repoRefs.some((r) => r.url.toLowerCase().includes(repoUrl) || repoUrl.includes(r.url.toLowerCase()))) {
          score += 120;
          reasons.push("Matched repository URL");
        }
      }
      if (wsPath) {
        if (p.repoRefs.some((r) => r.localPath && (r.localPath.toLowerCase() === wsPath || wsPath.includes(r.localPath.toLowerCase())))) {
          score += 110;
          reasons.push("Matched local workspace path");
        }
      }
      if (q) {
        if (p.id.toLowerCase() === q || p.slug.toLowerCase() === q || p.name.toLowerCase() === q) {
          score += 100;
          reasons.push("Exact project name/slug/ID match");
        } else if (p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q)) {
          score += 75;
          reasons.push("Project name match");
        }
        const hay = `${p.description} ${p.objective} ${p.tags.join(" ")} ${p.requirements.join(" ")}`.toLowerCase();
        if (hay.includes(q)) {
          score += 45;
          reasons.push("Matched objective/requirements");
        } else if (qTokens.length > 0) {
          const hits = qTokens.filter((tok) => `${p.name.toLowerCase()} ${hay}`.includes(tok));
          if (hits.length > 0) {
            score += Math.round((hits.length / qTokens.length) * 40);
            reasons.push(`Matched keywords: ${hits.join(", ")}`);
          }
        }
        if (pTasks.some((t) => `${t.key} ${t.title}`.toLowerCase().includes(q))) {
          score += 35;
          reasons.push("Matched active task");
        }
      } else if (!repoUrl && !wsPath) {
        // No filter: rank by recency + active tasks + favorites
        score = (p.favorite ? 30 : 0) + Math.min(30, pTasks.length * 5) + (pHandoff ? 20 : 0) + 10;
        reasons.push(pHandoff ? "Recent handoff available" : "Active project");
      }

      if (score > 0) {
        scored.push({
          project: {
            id: p.id,
            slug: p.slug,
            name: p.name,
            status: p.status,
            priority: p.priority,
            objective: p.objective,
            repoRefs: p.repoRefs,
          },
          score,
          matchReasons: reasons,
          activeTaskCount: pTasks.length,
          latestHandoffAt: pHandoff?.createdAt ?? null,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score || b.activeTaskCount - a.activeTaskCount);
    const limited = scored.slice(0, Math.min(20, input.limit ?? 8));
    const ambiguous = limited.length > 1 && limited[0]!.score - limited[1]!.score < 20;
    return {
      matches: limited,
      ambiguous,
      recommendedProjectId: !ambiguous && limited[0] ? limited[0].project.id : null,
    };
  }

  /**
   * Compact delta summary of everything changed in a project since a sync sequence cursor or checkpoint.
   */
  async getProjectChangesSince(
    projectId: string,
    sinceSeq = 0,
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<ProjectChangesSince> {
    const project = await this.getProject(projectId, principal);
    const sync = this.isPg
      ? await pgPullSyncChanges({ sinceSeq, projectId: project.id, limit: 201, allowedNativeKinds:NATIVE_KINDS.filter(k=>principal.scopes.includes("*")||principal.scopes.includes(nativeScope(k,"read")!)) })
      : await this.getSyncState(sinceSeq);

    const matching = sync.changes.filter(c => c.projectId === project.id || c.entityId === project.id);
    const projectChanges = matching.slice(0,200);
    const hasMore = matching.length > 200;
    const summary = {
      tasksChanged: 0,
      docsChanged: 0,
      intelligenceChanged: 0,
      messagesAdded: 0,
      checkpointsAdded: 0,
      handoffsAdded: 0,
    };
    const items = projectChanges.map((c) => {
      const p = (c.payload && typeof c.payload === "object" ? c.payload : {}) as Record<string, unknown>;
      const et = canonicalEntityType(c.entityType, p);
      if (et === "task") summary.tasksChanged += 1;
      else if (et === "document") summary.docsChanged += 1;
      else if (isIntelligenceEntityType(et)) summary.intelligenceChanged += 1;
      else if (et === "message") summary.messagesAdded += 1;
      else if (et === "checkpoint") summary.checkpointsAdded += 1;
      else if (et === "handoff") summary.handoffsAdded += 1;

      const title = String(p.title ?? p.name ?? p.label ?? (typeof p.body === "string" ? p.body.slice(0, 60) : "") ?? c.entityId);
      return {
        seq: c.seq,
        entityType: et,
        entityId: c.entityId,
        op: c.op,
        version: c.version,
        deviceId: c.deviceId,
        title,
        at: c.at,
      };
    });

    return {
      projectId: project.id,
      sinceSeq,
      currentSeq: sync.currentSeq,
      nextSeq: hasMore ? items[items.length-1]!.seq : sync.currentSeq,
      hasMore,
      changeCount: items.length,
      summary,
      changes: items,
      generatedAt: nowIso(),
    };
  }

  // -------------------------------------------------------------------------
  // Milestones
  // -------------------------------------------------------------------------
  async listMilestones(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<Milestone[]> {
    if (this.isPg) {
      const rows = await pgListEntitiesByTypes<Milestone>({ entityTypes: ["milestone"], projectId });
      return rows
        .map((r) => r.payload)
        .filter((m) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(m.projectId))
        .sort((a, b) => a.order - b.order);
    }
    await this.init();
    return this.data.milestones
      .filter((m) => !projectId || m.projectId === projectId)
      .filter((m) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(m.projectId))
      .sort((a, b) => a.order - b.order);
  }

  async createMilestone(
    input: { projectId: string; title: string; description?: string; dueDate?: string | null },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Milestone> {
    await this.getProject(input.projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Milestone title is required", 400);
    const at = nowIso();

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const existing = await pgListEntitiesByTypes<Milestone>({ entityTypes: ["milestone"], projectId: input.projectId, client });
        const milestone: Milestone = {
          id: makeId("mls"),
          projectId: input.projectId,
          title,
          description: (input.description ?? "").trim(),
          dueDate: input.dueDate ?? null,
          status: "planned",
          order: existing.length,
          createdAt: at,
          updatedAt: at,
        };
        await pgCommitEntityTx(client, {
          entityType: "milestone",
          entityId: milestone.id,
          projectId: milestone.projectId,
          op: "upsert",
          version: 1,
          payload: milestone as unknown as Record<string, unknown>,
          eventType: "milestone.created",
          principal,
        });
        return milestone;
      });
    }

    await this.init();
    const milestone: Milestone = {
      id: makeId("mls"),
      projectId: input.projectId,
      title,
      description: (input.description ?? "").trim(),
      dueDate: input.dueDate ?? null,
      status: "planned",
      order: this.data.milestones.filter((m) => m.projectId === input.projectId).length,
      createdAt: at,
      updatedAt: at,
    };
    this.data.milestones.push(milestone);
    this.recordSyncAndEvent("milestone", milestone.id, milestone.projectId, "upsert", 1, milestone, "milestone.created", principal.id);
    await this.persist();
    return milestone;
  }

  // -------------------------------------------------------------------------
  // Tasks & Issues (with ACID concurrency-safe lease claiming & dependency checks)
  // -------------------------------------------------------------------------
  async listTasks(
    filter: {
      projectId?: string;
      status?: TaskStatus;
      priority?: Priority;
      assignedAssistantId?: string;
      search?: string;
      dueDate?: string;
    } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task[]> {
    const rawTasks = this.isPg
      ? (await pgListEntitiesByTypes<Task>({ entityTypes: ["task"], projectId: filter.projectId })).map((r) => r.payload)
      : (await this.init(), this.data.tasks);
    const now = Date.now();
    const q = filter.search?.trim().toLowerCase() ?? "";
    return rawTasks
      .filter((t) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(t.projectId))
      .filter((t) => !filter.projectId || t.projectId === filter.projectId)
      .filter((t) => !filter.status || t.status === filter.status)
      .filter((t) => !filter.priority || t.priority === filter.priority)
      .filter((t) => !filter.assignedAssistantId || t.assignedAssistantId === filter.assignedAssistantId)
      .filter((t) => !filter.dueDate || (t.dueDate && t.dueDate.startsWith(filter.dueDate)))
      .filter((t) => !q || `${t.key} ${t.title} ${t.description} ${t.labels.join(" ")}`.toLowerCase().includes(q))
      .map((t) => {
        if (t.claim && Date.parse(t.claim.expiresAt) <= now) {
          return { ...t, claim: null };
        }
        return t;
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async getTask(idOrKey: string, principal: Principal = OWNER_PRINCIPAL): Promise<Task> {
    if (this.isPg) {
      const direct = await pgGetEntityById<Task>("task", idOrKey);
      let task = direct?.payload ?? null;
      if (!task) {
        const all = await pgListEntitiesByTypes<Task>({ entityTypes: ["task"] });
        task = all.map((r) => r.payload).find((t) => t.id === idOrKey || t.key.toLowerCase() === idOrKey.toLowerCase()) ?? null;
      }
      if (!task) throw new WorkspaceError("NOT_FOUND", `Task not found: ${idOrKey}`, 404);
      assertProjectAccess(principal, task.projectId);
      return task;
    }
    await this.init();
    const task = this.data.tasks.find((t) => t.id === idOrKey || t.key.toLowerCase() === idOrKey.toLowerCase());
    if (!task) throw new WorkspaceError("NOT_FOUND", `Task not found: ${idOrKey}`, 404);
    assertProjectAccess(principal, task.projectId);
    return task;
  }

  async createTask(
    input: {
      projectId: string;
      title: string;
      description?: string;
      parentTaskId?: string | null;
      milestoneId?: string | null;
      cycle?: string | null;
      status?: TaskStatus;
      priority?: Priority;
      labels?: string[];
      humanOwner?: string | null;
      assignedAssistantId?: string | null;
      acceptanceCriteria?: string[];
      dependencyIds?: string[];
      dueDate?: string | null;
      estimateHours?: number | null;
      relatedKnowledgeIds?: string[];
      relatedRuleIds?: string[];
      relatedSkillIds?: string[];
      relatedDecisionIds?: string[];
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task> {
    const project = await this.getProject(input.projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Task title is required", 400);
    const prefix = project.slug.replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase() || "TSK";
    const at = nowIso();

    const buildTask = (nextNum: number): Task => ({
      id: makeId("tsk"),
      key: `${prefix}-${nextNum}`,
      projectId: project.id,
      parentTaskId: input.parentTaskId ?? null,
      milestoneId: input.milestoneId ?? null,
      cycle: input.cycle ?? null,
      title,
      description: (input.description ?? "").trim(),
      status: input.status ?? "ready",
      priority: input.priority ?? "medium",
      labels: (input.labels ?? []).map((l) => l.trim()).filter(Boolean),
      humanOwner: input.humanOwner ?? null,
      assignedAssistantId: input.assignedAssistantId ?? null,
      acceptanceCriteria: (input.acceptanceCriteria ?? []).map((c) => c.trim()).filter(Boolean),
      dependencyIds: input.dependencyIds ?? [],
      blockerReason: null,
      dueDate: input.dueDate ?? null,
      estimateHours: input.estimateHours ?? null,
      claim: null,
      comments: [],
      evidence: [],
      relatedKnowledgeIds: input.relatedKnowledgeIds ?? [],
      relatedRuleIds: input.relatedRuleIds ?? [],
      relatedSkillIds: input.relatedSkillIds ?? [],
      relatedDecisionIds: input.relatedDecisionIds ?? [],
      repoBranch: null,
      commitSha: null,
      prNumber: null,
      history: [{ at, actorId: principal.id, actorName: principal.name, action: "created", detail: `Created ${prefix}-${nextNum}` }],
      version: 1,
      createdAt: at,
      updatedAt: at,
      completedAt: null,
    });

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const nextNum = await pgNextTaskNumberTx(client, project.id);
        const task = buildTask(nextNum);
        const { seq } = await pgCommitEntityTx(client, {
          entityType: "task",
          entityId: task.id,
          projectId: project.id,
          op: "upsert",
          version: 1,
          payload: task as unknown as Record<string, unknown>,
          eventType: "task.created",
          principal,
          auditAction: "task.create",
          auditDetail: `Created task ${task.key}: ${task.title}`,
        });
        await this.pgTriggerAutomationsTx(client, "task.created", "task", task.id, project.id, seq);
        return task;
      });
    }

    await this.init();
    const nextNum = (this.data.taskCounters[project.id] ?? 0) + 1;
    this.data.taskCounters[project.id] = nextNum;
    const task = buildTask(nextNum);
    this.data.tasks.push(task);
    this.recordSyncAndEvent("task", task.id, project.id, "upsert", 1, task, "task.created", principal.id);
    this.recordAudit(principal, "task.create", "task", task.id, project.id, "ok", `Created task ${task.key}: ${task.title}`);
    await this.persist();
    return task;
  }

  private async checkUnresolvedDependencies(
    task: Task,
    client?: PoolClient,
  ): Promise<Task[]> {
    if (!task.dependencyIds.length) return [];
    const all = this.isPg
      ? (await pgListEntitiesByTypes<Task>({ entityTypes: ["task"], projectId: task.projectId, client })).map((r) => r.payload)
      : this.data.tasks;
    return all.filter(
      (other) =>
        task.dependencyIds.includes(other.id) &&
        other.status !== "done" &&
        other.status !== "verified",
    );
  }

  async claimTask(
    taskId: string,
    assistantId: string,
    assistantName: string,
    leaseMs = DEFAULT_LEASE_MS,
    principal: Principal = OWNER_PRINCIPAL,
    opts: { enforceDependencies?: boolean } = {},
  ): Promise<Task> {
    if (principal.role !== "owner") {
      if (assistantId !== principal.id) throw new WorkspaceError("FORBIDDEN", "A task can only be claimed under your authenticated identity.",403);
      assistantName = principal.name;
    }
    if (this.isPg) {
      const resolved = await this.getTask(taskId, principal);
      try {
        return await pgTransaction(async (client) => {
          const row = await pgGetEntityById<Task>("task", resolved.id, { client, forUpdate: true });
          if (!row) throw new WorkspaceError("NOT_FOUND", `Task not found: ${taskId}`, 404);
          const task = structuredClone(row.payload);
          const now = Date.now();
          if (task.claim && Date.parse(task.claim.expiresAt) > now && task.claim.assistantId !== assistantId) {
            throw new WorkspaceError(
              "CONFLICT",
              `Task ${task.key} is already claimed by ${task.claim.assistantName} until ${task.claim.expiresAt}`,
              409,
              { heldBy: task.claim.assistantId, expiresAt: task.claim.expiresAt },
            );
          }
          if (opts.enforceDependencies && task.dependencyIds.length > 0) {
            const openDeps = await this.checkUnresolvedDependencies(task, client);
            if (openDeps.length > 0) {
              throw new WorkspaceError(
                "CONFLICT",
                `Task ${task.key} is blocked by unresolved dependencies: ${openDeps.map((d) => d.key).join(", ")}`,
                409,
                { unresolvedDependencies: openDeps.map((d) => ({ id: d.id, key: d.key, status: d.status })) },
              );
            }
          }
          const at = new Date(now).toISOString();
          const expiresAt = new Date(now + Math.max(1000, leaseMs)).toISOString();
          task.claim = {
            assistantId,
            assistantName,
            leaseToken: makeId("lse"),
            claimedAt: at,
            heartbeatAt: at,
            expiresAt,
          };
          task.assignedAssistantId = assistantId;
          if (task.status === "backlog" || task.status === "ready") task.status = "in_progress";
          task.version += 1;
          task.updatedAt = at;
          task.history.push({ at, actorId: assistantId, actorName: assistantName, action: "claimed", detail: `Lease valid until ${expiresAt}` });
          const { seq } = await pgCommitEntityTx(client, {
            entityType: "task",
            entityId: task.id,
            projectId: task.projectId,
            op: "upsert",
            version: task.version,
            payload: task as unknown as Record<string, unknown>,
            eventType: "task.claimed",
            principal,
            auditAction: "task.claim",
            auditDetail: `${assistantName} claimed ${task.key}`,
          });
          await this.pgTriggerAutomationsTx(client, "task.claimed", "task", task.id, task.projectId, seq);
          return task;
        });
      } catch (err) {
        if (err instanceof WorkspaceError && err.status === 409) {
          await pgRecordAuditStandalone({
            principal,
            action: "task.claim",
            resourceType: "task",
            resourceId: resolved.id,
            projectId: resolved.projectId,
            outcome: "conflict",
            detail: err.message,
          }).catch(() => undefined);
        }
        throw err;
      }
    }

    await this.init();
    const task = await this.getTask(taskId, principal);
    const now = Date.now();
    if (task.claim && Date.parse(task.claim.expiresAt) > now && task.claim.assistantId !== assistantId) {
      this.recordAudit(principal, "task.claim", "task", task.id, task.projectId, "conflict", `Denied claim by ${assistantName}; held by ${task.claim.assistantName}`);
      throw new WorkspaceError(
        "CONFLICT",
        `Task ${task.key} is already claimed by ${task.claim.assistantName} until ${task.claim.expiresAt}`,
        409,
        { heldBy: task.claim.assistantId, expiresAt: task.claim.expiresAt },
      );
    }
    if (opts.enforceDependencies && task.dependencyIds.length > 0) {
      const openDeps = await this.checkUnresolvedDependencies(task);
      if (openDeps.length > 0) {
        throw new WorkspaceError(
          "CONFLICT",
          `Task ${task.key} is blocked by unresolved dependencies: ${openDeps.map((d) => d.key).join(", ")}`,
          409,
          { unresolvedDependencies: openDeps.map((d) => ({ id: d.id, key: d.key, status: d.status })) },
        );
      }
    }
    const at = new Date(now).toISOString();
    const expiresAt = new Date(now + Math.max(1000, leaseMs)).toISOString();
    task.claim = {
      assistantId,
      assistantName,
      leaseToken: makeId("lse"),
      claimedAt: at,
      heartbeatAt: at,
      expiresAt,
    };
    task.assignedAssistantId = assistantId;
    if (task.status === "backlog" || task.status === "ready") task.status = "in_progress";
    task.version += 1;
    task.updatedAt = at;
    task.history.push({ at, actorId: assistantId, actorName: assistantName, action: "claimed", detail: `Lease valid until ${expiresAt}` });
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, "task.claimed", assistantId);
    this.recordAudit(principal, "task.claim", "task", task.id, task.projectId, "ok", `${assistantName} claimed ${task.key}`);
    await this.persist();
    return structuredClone(task);
  }

  async heartbeatTask(
    taskId: string,
    leaseToken: string,
    extendMs = DEFAULT_LEASE_MS,
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task> {
    if (this.isPg) {
      const resolved = await this.getTask(taskId, principal);
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<Task>("task", resolved.id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Task not found: ${taskId}`, 404);
        const task = structuredClone(row.payload);
        const now = Date.now();
        if (!task.claim || (principal.role !== "owner" && task.claim.assistantId !== principal.id) || task.claim.leaseToken !== leaseToken || Date.parse(task.claim.expiresAt) <= now) {
          throw new WorkspaceError("CONFLICT", "Task lease is expired or superseded", 409, { code: "STALE_LEASE" });
        }
        task.claim.heartbeatAt = new Date(now).toISOString();
        task.claim.expiresAt = new Date(now + Math.max(1000, extendMs)).toISOString();
        task.updatedAt = task.claim.heartbeatAt;
        await pgCommitEntityTx(client, {
          entityType: "task",
          entityId: task.id,
          projectId: task.projectId,
          op: "upsert",
          version: task.version,
          payload: task as unknown as Record<string, unknown>,
        });
        return task;
      });
    }

    await this.init();
    const task = await this.getTask(taskId, principal);
    const now = Date.now();
    if (!task.claim || (principal.role !== "owner" && task.claim.assistantId !== principal.id) || task.claim.leaseToken !== leaseToken || Date.parse(task.claim.expiresAt) <= now) {
      throw new WorkspaceError("CONFLICT", "Task lease is expired or superseded", 409, { code: "STALE_LEASE" });
    }
    task.claim.heartbeatAt = new Date(now).toISOString();
    task.claim.expiresAt = new Date(now + Math.max(1000, extendMs)).toISOString();
    task.updatedAt = task.claim.heartbeatAt;
    await this.persist();
    return task;
  }

  async releaseTask(taskId: string, principal: Principal = OWNER_PRINCIPAL): Promise<Task> {
    if (this.isPg) {
      const resolved = await this.getTask(taskId, principal);
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<Task>("task", resolved.id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Task not found: ${taskId}`, 404);
        const task = structuredClone(row.payload);
        const at = nowIso();
        if (task.claim && principal.role !== "owner" && task.claim.assistantId !== principal.id)
          throw new WorkspaceError("FORBIDDEN","Only the lease holder or owner can release this task.",403);
        task.claim = null;
        task.version += 1;
        task.updatedAt = at;
        task.history.push({ at, actorId: principal.id, actorName: principal.name, action: "released", detail: "Claim released" });
        await pgCommitEntityTx(client, {
          entityType: "task",
          entityId: task.id,
          projectId: task.projectId,
          op: "upsert",
          version: task.version,
          payload: task as unknown as Record<string, unknown>,
          eventType: "task.released",
          principal,
        });
        return task;
      });
    }

    await this.init();
    const task = await this.getTask(taskId, principal);
    const at = nowIso();
    if (task.claim && principal.role !== "owner" && task.claim.assistantId !== principal.id)
          throw new WorkspaceError("FORBIDDEN","Only the lease holder or owner can release this task.",403);
        task.claim = null;
    task.version += 1;
    task.updatedAt = at;
    task.history.push({ at, actorId: principal.id, actorName: principal.name, action: "released", detail: "Claim released" });
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, "task.released", principal.id);
    await this.persist();
    return task;
  }

  async updateTask(
    taskId: string,
    patch: Partial<
      Pick<
        Task,
        | "title"
        | "description"
        | "status"
        | "priority"
        | "labels"
        | "humanOwner"
        | "assignedAssistantId"
        | "acceptanceCriteria"
        | "dependencyIds"
        | "blockerReason"
        | "dueDate"
        | "estimateHours"
        | "milestoneId"
        | "cycle"
        | "repoBranch"
        | "commitSha"
        | "prNumber"
      >
    > & { leaseToken?: string; expectedVersion?: number; requireEvidenceForDone?: boolean; enforceDependencies?: boolean },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task> {
    const mutate = async (task: Task, client?: PoolClient): Promise<{ task: Task; changes: string[]; eventType: string }> => {
      const now = Date.now();
      if (task.claim && Date.parse(task.claim.expiresAt) > now && principal.role !== "owner" && task.claim.assistantId !== principal.id)
        throw new WorkspaceError("CONFLICT","This task is leased by another assistant.",409);
      if (patch.leaseToken !== undefined) {
        if (!task.claim || task.claim.leaseToken !== patch.leaseToken || Date.parse(task.claim.expiresAt) <= now) {
          throw new WorkspaceError(
            "CONFLICT",
            `Stale or expired lease token for ${task.key}; task state was not overwritten`,
            409,
            { code: "STALE_LEASE", currentVersion: task.version },
          );
        }
      }
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== task.version) {
        throw new WorkspaceError("CONFLICT", `Version conflict on ${task.key}`, 409, {
          currentVersion: task.version,
        });
      }

      const nextStatus = patch.status ?? task.status;
      if (
        patch.status &&
        (nextStatus === "verified" || nextStatus === "done") &&
        (patch.enforceDependencies ?? false) &&
        task.dependencyIds.length > 0
      ) {
        const openDeps = await this.checkUnresolvedDependencies(task, client);
        if (openDeps.length > 0) {
          throw new WorkspaceError(
            "CONFLICT",
            `Cannot move ${task.key} to ${nextStatus}: unresolved dependencies ${openDeps.map((d) => d.key).join(", ")}`,
            409,
            { unresolvedDependencies: openDeps.map((d) => ({ id: d.id, key: d.key, status: d.status })) },
          );
        }
      }

      if (
        patch.status &&
        (nextStatus === "verified" || nextStatus === "done") &&
        (patch.requireEvidenceForDone ?? (task.acceptanceCriteria.length > 0 && principal.role === "assistant"))
      ) {
        const hasPassingEvidence = task.evidence.some((e) => e.passed);
        if (!hasPassingEvidence) {
          throw new WorkspaceError(
            "VALIDATION",
            `Task ${task.key} requires passing verification evidence before transitioning to ${nextStatus}`,
            422,
          );
        }
      }

      const changes: string[] = [];
      if (patch.title !== undefined && patch.title.trim()) { task.title = patch.title.trim(); changes.push("title"); }
      if (patch.description !== undefined) { task.description = patch.description; changes.push("description"); }
      if (patch.status !== undefined && patch.status !== task.status) {
        changes.push(`status:${task.status}->${patch.status}`);
        task.status = patch.status;
        if (patch.status === "done") task.completedAt = nowIso();
        if (patch.status !== "done") task.completedAt = null;
      }
      if (patch.priority !== undefined) { task.priority = patch.priority; changes.push("priority"); }
      if (patch.labels !== undefined) task.labels = patch.labels;
      if (patch.humanOwner !== undefined) task.humanOwner = patch.humanOwner;
      if (patch.assignedAssistantId !== undefined) task.assignedAssistantId = patch.assignedAssistantId;
      if (patch.acceptanceCriteria !== undefined) task.acceptanceCriteria = patch.acceptanceCriteria;
      if (patch.dependencyIds !== undefined) task.dependencyIds = patch.dependencyIds;
      if (patch.blockerReason !== undefined) task.blockerReason = patch.blockerReason;
      if (patch.dueDate !== undefined) task.dueDate = patch.dueDate;
      if (patch.estimateHours !== undefined) task.estimateHours = patch.estimateHours;
      if (patch.milestoneId !== undefined) task.milestoneId = patch.milestoneId;
      if (patch.cycle !== undefined) task.cycle = patch.cycle;
      if (patch.repoBranch !== undefined) task.repoBranch = patch.repoBranch;
      if (patch.commitSha !== undefined) task.commitSha = patch.commitSha;
      if (patch.prNumber !== undefined) task.prNumber = patch.prNumber;

      const at = nowIso();
      task.version += 1;
      task.updatedAt = at;
      task.history.push({ at, actorId: principal.id, actorName: principal.name, action: "updated", detail: changes.join(", ") || "fields updated" });
      const eventType =
        patch.status === "blocked" ? "task.blocked" : patch.status === "done" ? "task.completed" : "task.updated";
      return { task, changes, eventType };
    };

    if (this.isPg) {
      const resolved = await this.getTask(taskId, principal);
      try {
        return await pgTransaction(async (client) => {
          const row = await pgGetEntityById<Task>("task", resolved.id, { client, forUpdate: true });
          if (!row) throw new WorkspaceError("NOT_FOUND", `Task not found: ${taskId}`, 404);
          const { task, changes, eventType } = await mutate(structuredClone(row.payload), client);
          const { seq } = await pgCommitEntityTx(client, {
            entityType: "task",
            entityId: task.id,
            projectId: task.projectId,
            op: "upsert",
            version: task.version,
            payload: task as unknown as Record<string, unknown>,
            eventType,
            principal,
            auditAction: eventType,
            auditDetail: `${task.key}: ${changes.join(", ")}`,
          });
          await this.pgTriggerAutomationsTx(client, eventType, "task", task.id, task.projectId, seq);
          return task;
        });
      } catch (err) {
        if (err instanceof WorkspaceError && err.status === 409) {
          await pgRecordAuditStandalone({
            principal,
            action: "task.update",
            resourceType: "task",
            resourceId: resolved.id,
            projectId: resolved.projectId,
            outcome: "conflict",
            detail: err.message,
          }).catch(() => undefined);
        }
        throw err;
      }
    }

    await this.init();
    const task = await this.getTask(taskId, principal);
    const { changes, eventType } = await mutate(task);
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, eventType, principal.id);
    this.recordAudit(principal, eventType, "task", task.id, task.projectId, "ok", `${task.key}: ${changes.join(", ")}`);
    await this.persist();
    return task;
  }

  async deleteTask(taskId: string, principal: Principal = OWNER_PRINCIPAL): Promise<{ id: string; key: string; deleted: true }> {
    const task = await this.getTask(taskId, principal);
    const at = nowIso();
    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "task",
          entityId: task.id,
          projectId: task.projectId,
          op: "delete",
          version: task.version + 1,
          payload: { id: task.id, key: task.key, deletedAt: at },
          eventType: "task.deleted",
          principal,
          auditAction: "task.delete",
          auditDetail: `Deleted task ${task.key}`,
        });
        return { id: task.id, key: task.key, deleted: true as const };
      });
    }
    await this.init();
    const idx = this.data.tasks.findIndex((t) => t.id === task.id);
    if (idx !== -1) this.data.tasks.splice(idx, 1);
    this.recordSyncAndEvent("task", task.id, task.projectId, "delete", task.version + 1, { id: task.id, key: task.key, deletedAt: at }, "task.deleted", principal.id);
    this.recordAudit(principal, "task.delete", "task", task.id, task.projectId, "ok", `Deleted task ${task.key}`);
    await this.persist();
    return { id: task.id, key: task.key, deleted: true };
  }

  async addTaskComment(taskId: string, body: string, principal: Principal = OWNER_PRINCIPAL): Promise<Task> {
    const trimmed = body.trim();
    if (!trimmed) throw new WorkspaceError("VALIDATION", "Comment body is required", 400);
    if (this.isPg) {
      const resolved = await this.getTask(taskId, principal);
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<Task>("task", resolved.id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Task not found: ${taskId}`, 404);
        const task = structuredClone(row.payload);
        const at = nowIso();
        task.comments.push({ id: makeId("cmt"), authorId: principal.id, authorName: principal.name, body: trimmed, createdAt: at });
        task.version += 1;
        task.updatedAt = at;
        await pgCommitEntityTx(client, {
          entityType: "task",
          entityId: task.id,
          projectId: task.projectId,
          op: "upsert",
          version: task.version,
          payload: task as unknown as Record<string, unknown>,
          eventType: "task.commented",
          principal,
        });
        return task;
      });
    }

    await this.init();
    const task = await this.getTask(taskId, principal);
    const at = nowIso();
    task.comments.push({ id: makeId("cmt"), authorId: principal.id, authorName: principal.name, body: trimmed, createdAt: at });
    task.version += 1;
    task.updatedAt = at;
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, "task.commented", principal.id);
    await this.persist();
    return task;
  }

  async addTaskEvidence(
    taskId: string,
    input: { summary: string; commands?: string[]; passed: boolean; artifactIds?: string[] },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task> {
    const buildEv = (at: string): VerificationEvidence => ({
      id: makeId("evd"),
      summary: input.summary.trim(),
      commands: (input.commands ?? []).map((c) => redactSecrets(c)),
      passed: input.passed,
      recordedBy: principal.name,
      recordedAt: at,
      artifactIds: input.artifactIds ?? [],
    });

    if (this.isPg) {
      const resolved = await this.getTask(taskId, principal);
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<Task>("task", resolved.id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Task not found: ${taskId}`, 404);
        const task = structuredClone(row.payload);
        const at = nowIso();
        const ev = buildEv(at);
        task.evidence.push(ev);
        if (ev.passed && (task.status === "in_progress" || task.status === "review")) task.status = "verified";
        task.version += 1;
        task.updatedAt = at;
        task.history.push({ at, actorId: principal.id, actorName: principal.name, action: "evidence", detail: `${ev.passed ? "PASS" : "FAIL"}: ${ev.summary}` });
        const { seq } = await pgCommitEntityTx(client, {
          entityType: "task",
          entityId: task.id,
          projectId: task.projectId,
          op: "upsert",
          version: task.version,
          payload: task as unknown as Record<string, unknown>,
          eventType: "task.verified",
          principal,
          auditAction: "task.evidence",
          auditDetail: `${task.key} evidence: ${ev.passed ? "PASS" : "FAIL"}`,
        });
        await this.pgTriggerAutomationsTx(client, "task.verified", "task", task.id, task.projectId, seq);
        return task;
      });
    }

    await this.init();
    const task = await this.getTask(taskId, principal);
    const at = nowIso();
    const ev = buildEv(at);
    task.evidence.push(ev);
    if (ev.passed && (task.status === "in_progress" || task.status === "review")) task.status = "verified";
    task.version += 1;
    task.updatedAt = at;
    task.history.push({ at, actorId: principal.id, actorName: principal.name, action: "evidence", detail: `${ev.passed ? "PASS" : "FAIL"}: ${ev.summary}` });
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, "task.verified", principal.id);
    this.recordAudit(principal, "task.evidence", "task", task.id, task.projectId, "ok", `${task.key} evidence: ${ev.passed ? "PASS" : "FAIL"}`);
    await this.persist();
    return task;
  }

  // -------------------------------------------------------------------------
  // Knowledge Documents (Markdown + nested parentId + [[backlinks]] + sections + versions)
  // -------------------------------------------------------------------------
  async listDocs(filter: { projectId?: string | null; scope?: EntityScope; search?: string } = {}, principal: Principal = OWNER_PRINCIPAL): Promise<KnowledgeDoc[]> {
    const rawDocs = this.isPg
      ? (await pgListEntitiesByTypes<KnowledgeDoc>({ entityTypes: ["document"], projectId: filter.projectId })).map((r) => r.payload)
      : (await this.init(), this.data.docs);
    const q = filter.search?.trim().toLowerCase() ?? "";
    return rawDocs
      .filter((d) => !d.projectId || principal.allowedProjectIds === null || principal.allowedProjectIds.includes(d.projectId))
      .filter((d) => filter.projectId === undefined || d.projectId === filter.projectId)
      .filter((d) => !filter.scope || d.scope === filter.scope)
      .filter((d) => !q || `${d.title} ${d.content} ${d.tags.join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async getDoc(id: string, principal: Principal = OWNER_PRINCIPAL): Promise<KnowledgeDoc> {
    if (this.isPg) {
      const row = await pgGetEntityById<KnowledgeDoc>("document", id);
      if (!row) throw new WorkspaceError("NOT_FOUND", `Document not found: ${id}`, 404);
      if (row.payload.projectId) assertProjectAccess(principal, row.payload.projectId);
      return row.payload;
    }
    await this.init();
    const doc = this.data.docs.find((d) => d.id === id);
    if (!doc) throw new WorkspaceError("NOT_FOUND", `Document not found: ${id}`, 404);
    if (doc.projectId) assertProjectAccess(principal, doc.projectId);
    return doc;
  }

  async createDoc(
    input: {
      title: string;
      content: string;
      projectId?: string | null;
      parentId?: string | null;
      scope?: EntityScope;
      tags?: string[];
      source?: string;
      confidence?: number;
      verification?: VerificationStatus;
      supersedesId?: string | null;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<KnowledgeDoc> {
    const projectId = input.projectId ?? null;
    if (projectId) await this.getProject(projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Document title is required", 400);
    const at = nowIso();
    const checksum = sha256Hex(input.content);
    const doc: KnowledgeDoc = {
      id: makeId("doc"),
      projectId,
      parentId: input.parentId ?? null,
      scope: input.scope ?? (projectId ? "project" : "global"),
      title,
      slug: slugify(title),
      content: input.content,
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      backlinks: extractBacklinkTargets(input.content),
      source: input.source?.trim() || principal.name,
      confidence: Math.min(1, Math.max(0, input.confidence ?? 0.8)),
      verification: input.verification ?? "unverified",
      supersedesId: input.supersedesId ?? null,
      supersededById: null,
      currentVersion: 1,
      versions: [{ version: 1, content: input.content, summary: "Initial version", checksum, updatedBy: principal.name, updatedAt: at }],
      createdAt: at,
      updatedAt: at,
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        if (input.supersedesId) {
          const oldRow = await pgGetEntityById<KnowledgeDoc>("document", input.supersedesId, { client, forUpdate: true });
          if (oldRow) {
            const old = structuredClone(oldRow.payload);
            old.supersededById = doc.id;
            old.verification = "superseded";
            old.updatedAt = at;
            await pgCommitEntityTx(client, {
              entityType: "document",
              entityId: old.id,
              projectId: old.projectId,
              op: "upsert",
              version: old.currentVersion + 1,
              payload: old as unknown as Record<string, unknown>,
            });
          }
        }
        await pgCommitEntityTx(client, {
          entityType: "document",
          entityId: doc.id,
          projectId: doc.projectId,
          op: "upsert",
          version: 1,
          payload: doc as unknown as Record<string, unknown>,
          eventType: "knowledge.updated",
          principal,
          auditAction: "doc.create",
          auditDetail: `Created document ${doc.title}`,
        });
        return doc;
      });
    }

    await this.init();
    if (input.supersedesId) {
      const old = this.data.docs.find((d) => d.id === input.supersedesId);
      if (old) {
        old.supersededById = doc.id;
        old.verification = "superseded";
        old.updatedAt = at;
      }
    }
    this.data.docs.push(doc);
    this.recordSyncAndEvent("document", doc.id, doc.projectId, "upsert", 1, doc, "knowledge.updated", principal.id);
    this.recordAudit(principal, "doc.create", "doc", doc.id, doc.projectId, "ok", `Created document ${doc.title}`);
    await this.persist();
    return doc;
  }

  async updateDoc(
    id: string,
    patch: {
      title?: string;
      content?: string;
      parentId?: string | null;
      tags?: string[];
      verification?: VerificationStatus;
      summary?: string;
      expectedVersion?: number;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<KnowledgeDoc> {
    const apply = (doc: KnowledgeDoc) => {
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== doc.currentVersion) {
        throw new WorkspaceError("CONFLICT", `Document revision conflict: expected v${patch.expectedVersion}, current v${doc.currentVersion}`, 409, {
          currentVersion: doc.currentVersion,
        });
      }
      const at = nowIso();
      if (patch.title !== undefined && patch.title.trim()) {
        doc.title = patch.title.trim();
        doc.slug = slugify(doc.title);
      }
      if (patch.parentId !== undefined) doc.parentId = patch.parentId;
      if (patch.tags !== undefined) doc.tags = patch.tags;
      if (patch.verification !== undefined) doc.verification = patch.verification;
      if (patch.content !== undefined && patch.content !== doc.content) {
        doc.content = patch.content;
        doc.backlinks = extractBacklinkTargets(patch.content);
        doc.currentVersion += 1;
        doc.versions.push({
          version: doc.currentVersion,
          content: patch.content,
          summary: patch.summary?.trim() || `Version ${doc.currentVersion}`,
          checksum: sha256Hex(patch.content),
          updatedBy: principal.name,
          updatedAt: at,
        });
      }
      doc.updatedAt = at;
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<KnowledgeDoc>("document", id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Document not found: ${id}`, 404);
        if (row.payload.projectId) assertProjectAccess(principal, row.payload.projectId);
        const doc = structuredClone(row.payload);
        apply(doc);
        await pgCommitEntityTx(client, {
          entityType: "document",
          entityId: doc.id,
          projectId: doc.projectId,
          op: "upsert",
          version: doc.currentVersion,
          payload: doc as unknown as Record<string, unknown>,
          eventType: "knowledge.updated",
          principal,
          auditAction: "doc.update",
          auditDetail: `Updated document ${doc.title} (v${doc.currentVersion})`,
        });
        return doc;
      });
    }

    await this.init();
    const doc = this.data.docs.find((d) => d.id === id);
    if (!doc) throw new WorkspaceError("NOT_FOUND", `Document not found: ${id}`, 404);
    if (doc.projectId) assertProjectAccess(principal, doc.projectId);
    apply(doc);
    this.recordSyncAndEvent("document", doc.id, doc.projectId, "upsert", doc.currentVersion, doc, "knowledge.updated", principal.id);
    await this.persist();
    return doc;
  }

  async getDocSection(id: string, heading: string, principal: Principal = OWNER_PRINCIPAL) {
    const doc = await this.getDoc(id, principal);
    const section = extractMarkdownSection(doc.content, heading);
    if (!section) throw new WorkspaceError("NOT_FOUND", `Section "${heading}" not found in "${doc.title}"`, 404);
    return {
      docId: doc.id,
      docTitle: doc.title,
      currentVersion: doc.currentVersion,
      heading: section.heading,
      level: section.level,
      body: section.body,
    };
  }

  async patchDocSection(
    id: string,
    input: { heading: string; content: string; expectedVersion?: number; summary?: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<KnowledgeDoc> {
    const doc = await this.getDoc(id, principal);
    if (input.expectedVersion !== undefined && input.expectedVersion !== doc.currentVersion) {
      throw new WorkspaceError("CONFLICT", `Document revision conflict: expected v${input.expectedVersion}, current v${doc.currentVersion}`, 409, {
        currentVersion: doc.currentVersion,
      });
    }
    const nextContent = patchMarkdownSectionContent(doc.content, input.heading, input.content);
    return this.updateDoc(
      id,
      {
        content: nextContent,
        expectedVersion: doc.currentVersion,
        summary: input.summary?.trim() || `Patched section "${input.heading}"`,
      },
      principal,
    );
  }

  async deleteDoc(id: string, principal: Principal = OWNER_PRINCIPAL): Promise<{ id: string; deleted: true }> {
    const doc = await this.getDoc(id, principal);
    const at = nowIso();
    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "document",
          entityId: doc.id,
          projectId: doc.projectId,
          op: "delete",
          version: doc.currentVersion + 1,
          payload: { id: doc.id, deletedAt: at },
          eventType: "knowledge.deleted",
          principal,
          auditAction: "doc.delete",
          auditDetail: `Deleted document ${doc.title}`,
        });
        return { id: doc.id, deleted: true as const };
      });
    }
    await this.init();
    const idx = this.data.docs.findIndex((d) => d.id === doc.id);
    if (idx !== -1) this.data.docs.splice(idx, 1);
    this.recordSyncAndEvent("document", doc.id, doc.projectId, "delete", doc.currentVersion + 1, { id: doc.id, deletedAt: at }, "knowledge.deleted", principal.id);
    await this.persist();
    return { id: doc.id, deleted: true };
  }

  // -------------------------------------------------------------------------
  // Permanent Intelligence
  // -------------------------------------------------------------------------
  async listIntelligence(
    filter: { kind?: IntelligenceKind; projectId?: string | null; scope?: EntityScope; search?: string; includeSuperseded?: boolean } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<IntelligenceItem[]> {
    const rawItems = this.isPg
      ? (
          await pgListEntitiesByTypes<IntelligenceItem>({
            entityTypes: filter.kind ? [filter.kind] : INTELLIGENCE_ENTITY_TYPES,
          })
        ).map((r) => r.payload)
      : (await this.init(), this.data.intelligence);
    const q = filter.search?.trim().toLowerCase() ?? "";
    return rawItems
      .filter((i) => filter.includeSuperseded || i.verification !== "superseded")
      .filter((i) => !i.projectId || principal.allowedProjectIds === null || principal.allowedProjectIds.includes(i.projectId))
      .filter((i) => !filter.kind || i.kind === filter.kind)
      .filter((i) => filter.projectId === undefined || i.projectId === filter.projectId || (filter.projectId !== null && i.scope === "global"))
      .filter((i) => !filter.scope || i.scope === filter.scope)
      .filter((i) => !q || `${i.title} ${i.content} ${i.summary} ${i.tags.join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async createIntelligence(
    input: {
      kind: IntelligenceKind;
      title: string;
      content: string;
      summary?: string;
      scope?: EntityScope;
      projectId?: string | null;
      tags?: string[];
      precedence?: RulePrecedence | null;
      provenance?: string;
      confidence?: number;
      verification?: VerificationStatus;
      supersedesId?: string | null;
      errorSignature?: string | null;
      rootCause?: string | null;
      preventionFix?: string | null;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<IntelligenceItem> {
    const projectId = input.projectId ?? null;
    if (projectId) await this.getProject(projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Title is required", 400);
    const at = nowIso();
    const item: IntelligenceItem = {
      id: makeId(input.kind.slice(0, 3)),
      kind: input.kind,
      scope: input.scope ?? (projectId ? "project" : "global"),
      projectId,
      title,
      content: redactSecrets(input.content),
      summary: redactSecrets((input.summary ?? input.content.slice(0, 180)).trim()),
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      precedence: input.kind === "rule" ? (input.precedence ?? "contextual") : (input.precedence ?? null),
      provenance: input.provenance?.trim() || principal.name,
      confidence: Math.min(1, Math.max(0, input.confidence ?? 0.85)),
      verification: input.verification ?? "unverified",
      supersedesId: input.supersedesId ?? null,
      supersededById: null,
      errorSignature: input.errorSignature ?? null,
      rootCause: input.rootCause ?? null,
      preventionFix: input.preventionFix ?? null,
      version: 1,
      createdAt: at,
      updatedAt: at,
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        if (input.supersedesId) {
          const priorRow = await pgGetEntityById<IntelligenceItem>(input.kind, input.supersedesId, { client, forUpdate: true });
          if (priorRow) {
            const prior = structuredClone(priorRow.payload);
            prior.supersededById = item.id;
            prior.verification = "superseded";
            prior.version += 1;
            prior.updatedAt = at;
            await pgCommitEntityTx(client, {
              entityType: prior.kind,
              entityId: prior.id,
              projectId: prior.projectId,
              op: "upsert",
              version: prior.version,
              payload: prior as unknown as Record<string, unknown>,
            });
          }
        }
        await pgCommitEntityTx(client, {
          entityType: item.kind,
          entityId: item.id,
          projectId: item.projectId,
          op: "upsert",
          version: 1,
          payload: item as unknown as Record<string, unknown>,
          eventType: "knowledge.updated",
          principal,
          auditAction: "intelligence.create",
          auditDetail: `Created ${item.kind}: ${item.title}`,
        });
        return item;
      });
    }

    await this.init();
    if (input.supersedesId) {
      const prior = this.data.intelligence.find((i) => i.id === input.supersedesId);
      if (prior) {
        prior.supersededById = item.id;
        prior.verification = "superseded";
        prior.version += 1;
        prior.updatedAt = at;
      }
    }
    this.data.intelligence.push(item);
    this.recordSyncAndEvent(item.kind, item.id, item.projectId, "upsert", 1, item, "knowledge.updated", principal.id);
    this.recordAudit(principal, "intelligence.create", item.kind, item.id, item.projectId, "ok", `Created ${item.kind}: ${item.title}`);
    await this.persist();
    return item;
  }

  async supersedeIntelligence(
    priorId: string,
    replacement: { title?: string; content: string; summary?: string; verification?: VerificationStatus; preventionFix?: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ prior: IntelligenceItem; current: IntelligenceItem }> {
    if (this.isPg) {
      const all = await pgListEntitiesByTypes<IntelligenceItem>({ entityTypes: INTELLIGENCE_ENTITY_TYPES });
      const prior = all.map((r) => r.payload).find((i) => i.id === priorId);
      if (!prior) throw new WorkspaceError("NOT_FOUND", `Intelligence item not found: ${priorId}`, 404);
      if (prior.projectId) assertProjectAccess(principal, prior.projectId);
      const current = await this.createIntelligence(
        {
          kind: prior.kind,
          scope: prior.scope,
          projectId: prior.projectId,
          title: replacement.title ?? prior.title,
          content: replacement.content,
          summary: replacement.summary,
          tags: prior.tags,
          precedence: prior.precedence,
          provenance: `Corrected by ${principal.name} (supersedes ${prior.id})`,
          confidence: Math.min(1, prior.confidence + 0.05),
          verification: replacement.verification ?? "verified",
          supersedesId: prior.id,
          errorSignature: prior.errorSignature,
          rootCause: prior.rootCause,
          preventionFix: replacement.preventionFix ?? prior.preventionFix,
        },
        principal,
      );
      const refreshedPrior = (await pgGetEntityById<IntelligenceItem>(prior.kind, prior.id))?.payload ?? {
        ...prior,
        verification: "superseded" as const,
        supersededById: current.id,
      };
      return { prior: refreshedPrior, current };
    }

    await this.init();
    const prior = this.data.intelligence.find((i) => i.id === priorId);
    if (!prior) throw new WorkspaceError("NOT_FOUND", `Intelligence item not found: ${priorId}`, 404);
    if (prior.projectId) assertProjectAccess(principal, prior.projectId);
    const current = await this.createIntelligence(
      {
        kind: prior.kind,
        scope: prior.scope,
        projectId: prior.projectId,
        title: replacement.title ?? prior.title,
        content: replacement.content,
        summary: replacement.summary,
        tags: prior.tags,
        precedence: prior.precedence,
        provenance: `Corrected by ${principal.name} (supersedes ${prior.id})`,
        confidence: Math.min(1, prior.confidence + 0.05),
        verification: replacement.verification ?? "verified",
        supersedesId: prior.id,
        errorSignature: prior.errorSignature,
        rootCause: prior.rootCause,
        preventionFix: replacement.preventionFix ?? prior.preventionFix,
      },
      principal,
    );
    return { prior, current };
  }

  // -------------------------------------------------------------------------
  // Structured Databases (single record set, 6 views, rollups/formulas, inline edit/delete)
  // -------------------------------------------------------------------------
  async listDatabases(projectId?: string | null, principal: Principal = OWNER_PRINCIPAL): Promise<StructuredDatabase[]> {
    const raw = this.isPg
      ? (await pgListEntitiesByTypes<StructuredDatabase>({ entityTypes: ["database"], projectId })).map((r) => r.payload)
      : (await this.init(), this.data.databases);
    return raw
      .filter((d) => !d.projectId || principal.allowedProjectIds === null || principal.allowedProjectIds.includes(d.projectId))
      .filter((d) => projectId === undefined || d.projectId === projectId);
  }

  async createDatabase(
    input: {
      name: string;
      description?: string;
      projectId?: string | null;
      properties?: DbPropertyDef[];
      views?: DbViewDef[];
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<StructuredDatabase> {
    if (input.projectId) await this.getProject(input.projectId, principal);
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Database name is required", 400);
    const at = nowIso();
    const properties: DbPropertyDef[] = input.properties?.length
      ? input.properties
      : [
          { id: "title", name: "Title", type: "text" },
          { id: "status", name: "Status", type: "status", options: ["Planned", "Active", "Review", "Done"] },
          { id: "owner", name: "Owner", type: "text" },
          { id: "due", name: "Due date", type: "date" },
        ];
    const views: DbViewDef[] = input.views?.length
      ? input.views
      : [
          { id: makeId("vw"), name: "Table", type: "table" },
          { id: makeId("vw"), name: "List", type: "list" },
          { id: makeId("vw"), name: "Board", type: "board", groupByPropertyId: "status" },
          { id: makeId("vw"), name: "Calendar", type: "calendar" },
          { id: makeId("vw"), name: "Gallery", type: "gallery" },
          { id: makeId("vw"), name: "Timeline", type: "timeline" },
        ];
    const db: StructuredDatabase = {
      id: makeId("db"),
      projectId: input.projectId ?? null,
      name,
      description: (input.description ?? "").trim(),
      properties,
      views,
      records: [],
      version: 1,
      createdAt: at,
      updatedAt: at,
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "database",
          entityId: db.id,
          projectId: db.projectId,
          op: "upsert",
          version: 1,
          payload: db as unknown as Record<string, unknown>,
          eventType: "database.created",
          principal,
        });
        return db;
      });
    }

    await this.init();
    this.data.databases.push(db);
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", 1, db, "database.created", principal.id);
    await this.persist();
    return db;
  }

  async addDatabaseProperty(
    dbId: string,
    prop: Omit<DbPropertyDef, "id"> & { id?: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<StructuredDatabase> {
    const propName = prop.name.trim();
    if (!propName) throw new WorkspaceError("VALIDATION", "Property name is required", 400);
    const propDef: DbPropertyDef = { ...prop, id: prop.id?.trim() || slugify(propName).replace(/-/g, "_"), name: propName };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<StructuredDatabase>("database", dbId, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
        if (row.payload.projectId) assertProjectAccess(principal, row.payload.projectId);
        const db = structuredClone(row.payload);
        if (db.properties.some((p) => p.id === propDef.id)) {
          throw new WorkspaceError("CONFLICT", `Property "${propDef.id}" already exists`, 409);
        }
        db.properties.push(propDef);
        db.version += 1;
        db.updatedAt = nowIso();
        await pgCommitEntityTx(client, {
          entityType: "database",
          entityId: db.id,
          projectId: db.projectId,
          op: "upsert",
          version: db.version,
          payload: db as unknown as Record<string, unknown>,
          eventType: "database.updated",
          principal,
        });
        return db;
      });
    }

    await this.init();
    const db = this.data.databases.find((d) => d.id === dbId);
    if (!db) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
    if (db.projectId) assertProjectAccess(principal, db.projectId);
    if (db.properties.some((p) => p.id === propDef.id)) {
      throw new WorkspaceError("CONFLICT", `Property "${propDef.id}" already exists`, 409);
    }
    db.properties.push(propDef);
    db.version += 1;
    db.updatedAt = nowIso();
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", db.version, db, "database.updated", principal.id);
    await this.persist();
    return db;
  }

  async addDatabaseRecord(
    dbId: string,
    values: DatabaseRecord["values"],
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<DatabaseRecord> {
    const at = nowIso();
    const rec: DatabaseRecord = { id: makeId("rec"), values, createdAt: at, updatedAt: at };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<StructuredDatabase>("database", dbId, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
        if (row.payload.projectId) assertProjectAccess(principal, row.payload.projectId);
        const db = structuredClone(row.payload);
        db.records.push(rec);
        db.version += 1;
        db.updatedAt = at;
        await pgCommitEntityTx(client, {
          entityType: "database",
          entityId: db.id,
          projectId: db.projectId,
          op: "upsert",
          version: db.version,
          payload: db as unknown as Record<string, unknown>,
          eventType: "database.updated",
          principal,
        });
        return rec;
      });
    }

    await this.init();
    const db = this.data.databases.find((d) => d.id === dbId);
    if (!db) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
    if (db.projectId) assertProjectAccess(principal, db.projectId);
    db.records.push(rec);
    db.version += 1;
    db.updatedAt = at;
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", db.version, db, "database.updated", principal.id);
    await this.persist();
    return rec;
  }

  async updateDatabaseRecord(
    dbId: string,
    recordId: string,
    values: DatabaseRecord["values"],
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<DatabaseRecord> {
    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<StructuredDatabase>("database", dbId, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
        if (row.payload.projectId) assertProjectAccess(principal, row.payload.projectId);
        const db = structuredClone(row.payload);
        const rec = db.records.find((r) => r.id === recordId);
        if (!rec) throw new WorkspaceError("NOT_FOUND", `Record not found: ${recordId}`, 404);
        rec.values = { ...rec.values, ...values };
        rec.updatedAt = nowIso();
        db.version += 1;
        db.updatedAt = rec.updatedAt;
        await pgCommitEntityTx(client, {
          entityType: "database",
          entityId: db.id,
          projectId: db.projectId,
          op: "upsert",
          version: db.version,
          payload: db as unknown as Record<string, unknown>,
          eventType: "database.updated",
          principal,
        });
        return rec;
      });
    }

    await this.init();
    const db = this.data.databases.find((d) => d.id === dbId);
    if (!db) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
    if (db.projectId) assertProjectAccess(principal, db.projectId);
    const rec = db.records.find((r) => r.id === recordId);
    if (!rec) throw new WorkspaceError("NOT_FOUND", `Record not found: ${recordId}`, 404);
    rec.values = { ...rec.values, ...values };
    rec.updatedAt = nowIso();
    db.version += 1;
    db.updatedAt = rec.updatedAt;
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", db.version, db, "database.updated", principal.id);
    await this.persist();
    return rec;
  }

  async deleteDatabaseRecord(
    dbId: string,
    recordId: string,
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ dbId: string; recordId: string; deleted: true }> {
    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<StructuredDatabase>("database", dbId, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
        if (row.payload.projectId) assertProjectAccess(principal, row.payload.projectId);
        const db = structuredClone(row.payload);
        const idx = db.records.findIndex((r) => r.id === recordId);
        if (idx === -1) throw new WorkspaceError("NOT_FOUND", `Record not found: ${recordId}`, 404);
        db.records.splice(idx, 1);
        db.version += 1;
        db.updatedAt = nowIso();
        await pgCommitEntityTx(client, {
          entityType: "database",
          entityId: db.id,
          projectId: db.projectId,
          op: "upsert",
          version: db.version,
          payload: db as unknown as Record<string, unknown>,
          eventType: "database.updated",
          principal,
        });
        return { dbId, recordId, deleted: true as const };
      });
    }

    await this.init();
    const db = this.data.databases.find((d) => d.id === dbId);
    if (!db) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
    if (db.projectId) assertProjectAccess(principal, db.projectId);
    const idx = db.records.findIndex((r) => r.id === recordId);
    if (idx === -1) throw new WorkspaceError("NOT_FOUND", `Record not found: ${recordId}`, 404);
    db.records.splice(idx, 1);
    db.version += 1;
    db.updatedAt = nowIso();
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", db.version, db, "database.updated", principal.id);
    await this.persist();
    return { dbId, recordId, deleted: true };
  }

  async queryDatabase(
    dbId: string,
    opts: { filterText?: string; filterProperty?: string; filterValue?: string; sortBy?: string; sortDir?: "asc" | "desc"; limit?: number } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ) {
    const allDbs = await this.listDatabases(undefined, principal);
    const db = allDbs.find((d) => d.id === dbId);
    if (!db) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);

    let rows = db.records.map((rec) => ({
      ...rec,
      values: evaluateComputedRecordValues(db, rec, allDbs),
    }));

    if (opts.filterProperty && opts.filterValue !== undefined) {
      const target = opts.filterValue.toLowerCase();
      rows = rows.filter((r) => {
        const v = r.values[opts.filterProperty!];
        if (Array.isArray(v)) return v.some((x) => x.toLowerCase() === target);
        return String(v ?? "").toLowerCase() === target;
      });
    }
    if (opts.filterText?.trim()) {
      const q = opts.filterText.trim().toLowerCase();
      rows = rows.filter((r) => JSON.stringify(r.values).toLowerCase().includes(q));
    }
    if (opts.sortBy) {
      const dir = opts.sortDir === "desc" ? -1 : 1;
      rows.sort((a, b) => {
        const av = a.values[opts.sortBy!];
        const bv = b.values[opts.sortBy!];
        if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
        return String(av ?? "").localeCompare(String(bv ?? "")) * dir;
      });
    }
    if (opts.limit && opts.limit > 0) rows = rows.slice(0, Math.min(500, opts.limit));

    return { database: { id: db.id, name: db.name, properties: db.properties, views: db.views }, total: rows.length, records: rows };
  }

  // -------------------------------------------------------------------------
  // Channels & Messages (dedup + threads + edit/delete + cursor pagination + promote)
  // -------------------------------------------------------------------------
  async listChannels(principal: Principal = OWNER_PRINCIPAL): Promise<Channel[]> {
    const raw = this.isPg
      ? (await pgListEntitiesByTypes<Channel>({ entityTypes: ["channel"] })).map((r) => r.payload)
      : (await this.init(), this.data.channels);
    return raw.filter(
      (c) => !c.projectId || principal.allowedProjectIds === null || principal.allowedProjectIds.includes(c.projectId),
    );
  }

  async createChannel(
    input: { name: string; description?: string; kind?: Channel["kind"]; projectId?: string | null },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Channel> {
    if (input.projectId) await this.getProject(input.projectId, principal);
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Channel name is required", 400);
    const at = nowIso();
    const ch: Channel = {
      id: makeId("chn"),
      slug: slugify(name),
      name,
      description: (input.description ?? "").trim(),
      kind: input.kind ?? (input.projectId ? "project" : "general"),
      projectId: input.projectId ?? null,
      unreadCount: 0,
      createdAt: at,
      updatedAt: at,
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "channel",
          entityId: ch.id,
          projectId: ch.projectId,
          op: "upsert",
          version: 1,
          payload: ch as unknown as Record<string, unknown>,
          eventType: "channel.created",
          principal,
        });
        return ch;
      });
    }

    await this.init();
    this.data.channels.push(ch);
    this.recordSyncAndEvent("channel", ch.id, ch.projectId, "upsert", 1, ch, "channel.created", principal.id);
    await this.persist();
    return ch;
  }

  async listMessages(
    channelId: string,
    principal: Principal = OWNER_PRINCIPAL,
    opts: { afterId?: string; since?: string; threadRootId?: string; savedOnly?: boolean; search?: string; limit?: number } = {},
  ): Promise<ChannelMessage[]> {
    const channels = await this.listChannels(principal);
    const ch = channels.find((c) => c.id === channelId || c.slug === channelId);
    if (!ch) throw new WorkspaceError("NOT_FOUND", `Channel not found: ${channelId}`, 404);
    if (ch.projectId) assertProjectAccess(principal, ch.projectId);

    const raw = this.isPg
      ? (await pgListEntitiesByTypes<ChannelMessage>({ entityTypes: ["message"] })).map((r) => r.payload)
      : (await this.init(), this.data.messages);

    let list = raw
      .filter((m) => m.channelId === ch.id && !m.deletedAt)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

    if (opts.threadRootId) list = list.filter((m) => m.threadRootId === opts.threadRootId || m.id === opts.threadRootId);
    if (opts.savedOnly) list = list.filter((m) => m.saved);
    if (opts.since) {
      const sinceMs = Date.parse(opts.since);
      if (Number.isFinite(sinceMs)) list = list.filter((m) => Date.parse(m.createdAt) > sinceMs);
    }
    if (opts.afterId) {
      const idx = list.findIndex((m) => m.id === opts.afterId);
      if (idx !== -1) list = list.slice(idx + 1);
    }
    if (opts.search?.trim()) {
      const q = opts.search.trim().toLowerCase();
      list = list.filter((m) => `${m.authorName} ${m.body} ${m.kind}`.toLowerCase().includes(q));
    }
    if (opts.limit && opts.limit > 0) list = list.slice(-Math.min(500, opts.limit));
    return list;
  }

  async postMessage(
    input: {
      channelId: string;
      body: string;
      kind?: MessageKind;
      threadRootId?: string | null;
      clientEventId?: string | null;
      authorType?: ChannelMessage["authorType"];
      linkedProjectId?: string | null;
      linkedTaskId?: string | null;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ message: ChannelMessage; deduplicated: boolean }> {
    const channels = await this.listChannels(principal);
    const ch = channels.find((c) => c.id === input.channelId || c.slug === input.channelId);
    if (!ch) throw new WorkspaceError("NOT_FOUND", `Channel not found: ${input.channelId}`, 404);
    if (ch.projectId) assertProjectAccess(principal, ch.projectId);

    const body = redactSecrets(input.body.trim());
    if (!body) throw new WorkspaceError("VALIDATION", "Message body is required", 400);
    const mentions = Array.from(body.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) => m[1]!);

    if (this.isPg) {
      return pgTransaction(async (client) => {
        if (input.clientEventId) {
          const dupRes = await client.query<{ payload: ChannelMessage }>(
            `SELECT COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities
             WHERE workspace_id = $1 AND entity_type = 'message' AND deleted = FALSE
               AND payload->>'channelId' = $2 AND payload->>'clientEventId' = $3
             LIMIT 1`,
            [DEFAULT_WORKSPACE_ID, ch.id, input.clientEventId],
          );
          if (dupRes.rows[0]) return { message: dupRes.rows[0].payload, deduplicated: true };
        }
        const at = nowIso();
        const message: ChannelMessage = {
          id: makeId("msg"),
          channelId: ch.id,
          threadRootId: input.threadRootId ?? null,
          authorId: principal.id,
          authorName: principal.name,
          authorType: input.authorType ?? (principal.role === "assistant" ? "assistant" : "human"),
          kind: input.kind ?? "message",
          body,
          mentions,
          pinned: false,
          saved: false,
          clientEventId: input.clientEventId ?? null,
          linkedProjectId: input.linkedProjectId ?? ch.projectId,
          linkedTaskId: input.linkedTaskId ?? null,
          linkedKnowledgeId: null,
          promotedTo: null,
          editedAt: null,
          deletedAt: null,
          createdAt: at,
        };
        const { seq } = await pgCommitEntityTx(client, {
          entityType: "message",
          entityId: message.id,
          projectId: ch.projectId,
          op: "upsert",
          version: 1,
          payload: message as unknown as Record<string, unknown>,
          eventType: "channel.message",
          principal,
        });
        await this.pgTriggerAutomationsTx(client, "channel.message", "message", message.id, ch.projectId, seq);
        return { message, deduplicated: false };
      });
    }

    await this.init();
    if (input.clientEventId) {
      const existing = this.data.messages.find((m) => m.channelId === ch.id && m.clientEventId === input.clientEventId);
      if (existing) return { message: existing, deduplicated: true };
    }
    const at = nowIso();
    const message: ChannelMessage = {
      id: makeId("msg"),
      channelId: ch.id,
      threadRootId: input.threadRootId ?? null,
      authorId: principal.id,
      authorName: principal.name,
      authorType: input.authorType ?? (principal.role === "assistant" ? "assistant" : "human"),
      kind: input.kind ?? "message",
      body,
      mentions,
      pinned: false,
      saved: false,
      clientEventId: input.clientEventId ?? null,
      linkedProjectId: input.linkedProjectId ?? ch.projectId,
      linkedTaskId: input.linkedTaskId ?? null,
      linkedKnowledgeId: null,
      promotedTo: null,
      editedAt: null,
      deletedAt: null,
      createdAt: at,
    };
    this.data.messages.push(message);
    ch.updatedAt = at;
    this.recordSyncAndEvent("message", message.id, ch.projectId, "upsert", 1, message, "channel.message", principal.id);
    await this.persist();
    return { message, deduplicated: false };
  }

  async editMessage(messageId: string, body: string, principal: Principal = OWNER_PRINCIPAL): Promise<ChannelMessage> {
    const clean = redactSecrets(body.trim());
    if (!clean) throw new WorkspaceError("VALIDATION", "Message body is required", 400);
    const mentions = Array.from(clean.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) => m[1]!);

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<ChannelMessage>("message", messageId, { client, forUpdate: true });
        if (!row || row.payload.deletedAt) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
        if (row.payload.linkedProjectId) assertProjectAccess(principal, row.payload.linkedProjectId);
        const msg = structuredClone(row.payload);
        msg.body = clean;
        msg.mentions = mentions;
        msg.editedAt = nowIso();
        await pgCommitEntityTx(client, {
          entityType: "message",
          entityId: msg.id,
          projectId: msg.linkedProjectId,
          op: "upsert",
          version: row.version + 1,
          payload: msg as unknown as Record<string, unknown>,
          eventType: "channel.message.edited",
          principal,
        });
        return msg;
      });
    }

    await this.init();
    const msg = this.data.messages.find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
    if (msg.linkedProjectId) assertProjectAccess(principal, msg.linkedProjectId);
    msg.body = clean;
    msg.mentions = mentions;
    msg.editedAt = nowIso();
    this.recordSyncAndEvent("message", msg.id, msg.linkedProjectId, "upsert", 2, msg, "channel.message.edited", principal.id);
    await this.persist();
    return msg;
  }

  async deleteMessage(messageId: string, principal: Principal = OWNER_PRINCIPAL): Promise<{ id: string; deleted: true }> {
    const at = nowIso();
    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<ChannelMessage>("message", messageId, { client, forUpdate: true });
        if (!row || row.payload.deletedAt) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
        if (row.payload.linkedProjectId) assertProjectAccess(principal, row.payload.linkedProjectId);
        await pgCommitEntityTx(client, {
          entityType: "message",
          entityId: messageId,
          projectId: row.payload.linkedProjectId,
          op: "delete",
          version: row.version + 1,
          payload: { id: messageId, deletedAt: at },
          eventType: "channel.message.deleted",
          principal,
        });
        return { id: messageId, deleted: true as const };
      });
    }

    await this.init();
    const msg = this.data.messages.find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
    if (msg.linkedProjectId) assertProjectAccess(principal, msg.linkedProjectId);
    msg.deletedAt = at;
    this.recordSyncAndEvent("message", msg.id, msg.linkedProjectId, "delete", 2, { id: msg.id, deletedAt: at }, "channel.message.deleted", principal.id);
    await this.persist();
    return { id: messageId, deleted: true };
  }

  async toggleMessageFlag(messageId: string, field: "pinned" | "saved", principal: Principal = OWNER_PRINCIPAL): Promise<ChannelMessage> {
    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<ChannelMessage>("message", messageId, { client, forUpdate: true });
        if (!row || row.payload.deletedAt) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
        if (row.payload.linkedProjectId) assertProjectAccess(principal, row.payload.linkedProjectId);
        const msg = structuredClone(row.payload);
        msg[field] = !msg[field];
        await pgCommitEntityTx(client, {
          entityType: "message",
          entityId: msg.id,
          projectId: msg.linkedProjectId,
          op: "upsert",
          version: row.version + 1,
          payload: msg as unknown as Record<string, unknown>,
        });
        return msg;
      });
    }

    await this.init();
    const msg = this.data.messages.find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
    if (msg.linkedProjectId) assertProjectAccess(principal, msg.linkedProjectId);
    msg[field] = !msg[field];
    await this.persist();
    return msg;
  }

  async promoteMessage(
    messageId: string,
    target: "task" | "decision" | "memory" | "lesson" | "knowledge",
    options: { projectId?: string | null; title?: string } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ message: ChannelMessage; createdType: string; createdId: string }> {
    const msg = this.isPg
      ? (await pgGetEntityById<ChannelMessage>("message", messageId))?.payload
      : (await this.init(), this.data.messages.find((m) => m.id === messageId && !m.deletedAt));
    if (!msg || msg.deletedAt) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
    const projects = await this.listProjects(principal, false);
    const projectId = options.projectId ?? msg.linkedProjectId ?? projects[0]?.id ?? null;
    const title = (options.title ?? msg.body.split("\n")[0] ?? "From channel").slice(0, 90);
    let createdId: string;
    const updatedMsg = structuredClone(msg);

    if (target === "task") {
      if (!projectId) throw new WorkspaceError("VALIDATION", "Select a project to promote a message to a task", 400);
      const task = await this.createTask(
        {
          projectId,
          title,
          description: `${msg.body}\n\n---\nSource: channel message \`${msg.id}\` by ${msg.authorName}`,
        },
        principal,
      );
      createdId = task.id;
      updatedMsg.linkedTaskId = task.id;
    } else if (target === "knowledge") {
      const doc = await this.createDoc(
        { title, content: msg.body, projectId, source: `channel:${msg.channelId}#${msg.id}` },
        principal,
      );
      createdId = doc.id;
      updatedMsg.linkedKnowledgeId = doc.id;
    } else {
      const item = await this.createIntelligence(
        { kind: target, title, content: msg.body, projectId, scope: projectId ? "project" : "global", provenance: `channel:${msg.channelId}#${msg.id}` },
        principal,
      );
      createdId = item.id;
    }
    updatedMsg.promotedTo = { entityType: target, entityId: createdId, at: nowIso() };

    if (this.isPg) {
      await pgTransaction(async (client) => {
        const cur = await pgGetEntityById<ChannelMessage>("message", messageId, { client, forUpdate: true });
        await pgCommitEntityTx(client, {
          entityType: "message",
          entityId: messageId,
          projectId: updatedMsg.linkedProjectId,
          op: "upsert",
          version: (cur?.version ?? 1) + 1,
          payload: updatedMsg as unknown as Record<string, unknown>,
        });
      });
      return { message: updatedMsg, createdType: target, createdId };
    }

    Object.assign(msg, updatedMsg);
    await this.persist();
    return { message: msg, createdType: target, createdId };
  }

  // -------------------------------------------------------------------------
  // Cross-Assistant Continuity: Checkpoints, Handoffs & Context Bundles
  // -------------------------------------------------------------------------
  async createCheckpoint(
    input: {
      projectId: string;
      label: string;
      summary: string;
      commitSha?: string | null;
      branch?: string | null;
      verificationPassed?: boolean;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Checkpoint> {
    await this.getProject(input.projectId, principal);
    const tasks = await this.listTasks({ projectId: input.projectId }, principal);
    const cp: Checkpoint = {
      id: makeId("chk"),
      projectId: input.projectId,
      label: input.label.trim() || "Checkpoint",
      summary: redactSecrets(input.summary.trim()),
      status: "saved",
      completedTaskIds: tasks.filter((t) => t.status === "done" || t.status === "verified").map((t) => t.id),
      remainingTaskIds: tasks.filter((t) => !["done", "verified", "cancelled"].includes(t.status)).map((t) => t.id),
      commitSha: input.commitSha ?? null,
      branch: input.branch ?? null,
      createdBy: principal.name,
      verificationPassed: Boolean(input.verificationPassed),
      createdAt: nowIso(),
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "checkpoint",
          entityId: cp.id,
          projectId: cp.projectId,
          op: "upsert",
          version: 1,
          payload: cp as unknown as Record<string, unknown>,
          eventType: "checkpoint.created",
          principal,
          auditAction: "checkpoint.create",
          auditDetail: `Checkpoint: ${cp.label}`,
        });
        return cp;
      });
    }

    await this.init();
    this.data.checkpoints.unshift(cp);
    this.recordSyncAndEvent("checkpoint", cp.id, cp.projectId, "upsert", 1, cp, "checkpoint.created", principal.id);
    this.recordAudit(principal, "checkpoint.create", "checkpoint", cp.id, cp.projectId, "ok", `Checkpoint: ${cp.label}`);
    await this.persist();
    return cp;
  }

  async createHandoff(
    input: Omit<Handoff, "id" | "version" | "createdAt">,
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Handoff> {
    await this.getProject(input.projectId, principal);
    const existing = await this.listHandoffs(input.projectId, principal);
    const handoff: Handoff = {
      id: makeId("hof"),
      version: existing.length + 1,
      sourceAssistant: input.sourceAssistant || principal.name,
      targetAssistant: input.targetAssistant ?? null,
      projectId: input.projectId,
      taskId: input.taskId ?? null,
      completedActions: input.completedActions.map(redactSecrets),
      currentState: redactSecrets(input.currentState),
      modifiedFiles: input.modifiedFiles,
      repoRefs: input.repoRefs,
      commitIds: input.commitIds,
      uncommittedRefs: input.uncommittedRefs ?? [],
      commandsExecuted: input.commandsExecuted.map(redactSecrets),
      verificationResults: input.verificationResults.map(redactSecrets),
      unresolvedIssues: input.unresolvedIssues,
      knownRisks: input.knownRisks,
      nextSteps: input.nextSteps,
      requiredPermissions: input.requiredPermissions ?? [],
      knowledgeRefs: input.knowledgeRefs ?? [],
      checkpointId: input.checkpointId ?? null,
      createdAt: nowIso(),
    };

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const { seq } = await pgCommitEntityTx(client, {
          entityType: "handoff",
          entityId: handoff.id,
          projectId: handoff.projectId,
          op: "upsert",
          version: handoff.version,
          payload: handoff as unknown as Record<string, unknown>,
          eventType: "handoff.created",
          principal,
          auditAction: "handoff.create",
          auditDetail: `Handoff v${handoff.version} from ${handoff.sourceAssistant}`,
        });
        await this.pgTriggerAutomationsTx(client, "handoff.created", "handoff", handoff.id, handoff.projectId, seq);
        return handoff;
      });
    }

    await this.init();
    this.data.handoffs.unshift(handoff);
    this.recordSyncAndEvent("handoff", handoff.id, handoff.projectId, "upsert", handoff.version, handoff, "handoff.created", principal.id);
    this.recordAudit(principal, "handoff.create", "handoff", handoff.id, handoff.projectId, "ok", `Handoff v${handoff.version} from ${handoff.sourceAssistant}`);
    await this.persist();
    return handoff;
  }

  async listHandoffs(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<Handoff[]> {
    const raw = this.isPg
      ? (await pgListEntitiesByTypes<Handoff>({ entityTypes: ["handoff"], projectId })).map((r) => r.payload)
      : (await this.init(), this.data.handoffs);
    return raw
      .filter((h) => !projectId || h.projectId === projectId)
      .filter((h) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(h.projectId))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.version - a.version);
  }

  async listCheckpoints(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<Checkpoint[]> {
    const raw = this.isPg
      ? (await pgListEntitiesByTypes<Checkpoint>({ entityTypes: ["checkpoint"], projectId })).map((r) => r.payload)
      : (await this.init(), this.data.checkpoints);
    return raw
      .filter((c) => !projectId || c.projectId === projectId)
      .filter((c) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(c.projectId))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async buildProjectContext(projectId: string, principal: Principal = OWNER_PRINCIPAL): Promise<ProjectContextBundle> {
    const project = await this.getProject(projectId, principal);
    const [milestones, tasks, checkpoints, handoffs, scopedIntel, artifacts, wsHealth] = await Promise.all([
      this.listMilestones(project.id, principal),
      this.listTasks({ projectId: project.id }, principal),
      this.listCheckpoints(project.id, principal),
      this.listHandoffs(project.id, principal),
      this.listIntelligence({ projectId: project.id }, principal),
      this.listArtifacts(project.id, principal),
      this.health(),
    ]);

    const activeMilestone = milestones.find((m) => m.status === "active") ?? milestones.find((m) => m.status === "planned") ?? null;
    const completedWork = tasks
      .filter((t) => t.status === "done" || t.status === "verified")
      .map((t) => ({ id: t.id, key: t.key, title: t.title, completedAt: t.completedAt }));
    const remainingWork = tasks
      .filter((t) => !["done", "verified", "cancelled"].includes(t.status))
      .map((t) => ({
        id: t.id,
        key: t.key,
        title: t.title,
        status: t.status,
        priority: t.priority,
        assignedAssistantId: t.assignedAssistantId,
        blockerReason: t.blockerReason,
      }));
    const latestCheckpoint = checkpoints[0] ?? null;
    const latestHandoff = handoffs[0] ?? null;

    const decisions = scopedIntel
      .filter((i) => i.kind === "decision")
      .slice(0, 12)
      .map((i) => ({ id: i.id, title: i.title, summary: i.summary, verification: i.verification }));
    const rules = scopedIntel
      .filter((i) => i.kind === "rule")
      .slice(0, 15)
      .map((i) => ({ id: i.id, title: i.title, precedence: i.precedence, summary: i.summary }));
    const skills = scopedIntel
      .filter((i) => i.kind === "skill")
      .slice(0, 12)
      .map((i) => ({ id: i.id, title: i.title, summary: i.summary }));
    const mistakes = scopedIntel
      .filter((i) => i.kind === "mistake" || i.kind === "lesson")
      .slice(0, 12)
      .map((i) => ({ id: i.id, title: i.title, preventionFix: i.preventionFix }));
    const knowledge = scopedIntel
      .filter((i) => ["memory", "software", "domain", "solution", "blueprint", "preference"].includes(i.kind))
      .slice(0, 15)
      .map((i) => ({ id: i.id, title: i.title, summary: i.summary, verification: i.verification }));

    // Freshness & contradiction diagnostics
    const now = Date.now();
    const ageHours = (iso?: string | null) => (iso ? Number(((now - Date.parse(iso)) / 3_600_000).toFixed(1)) : null);
    const cpAge = ageHours(latestCheckpoint?.createdAt);
    const hofAge = ageHours(latestHandoff?.createdAt);
    const warnings: string[] = [];
    if (wsHealth.counts.conflicts > 0) {
      warnings.push(`${wsHealth.counts.conflicts} unresolved sync conflict(s) exist in workspace; verify before overwriting.`);
    }
    const blockedCount = remainingWork.filter((t) => t.status === "blocked").length;
    if (blockedCount > 0) warnings.push(`${blockedCount} task(s) are currently blocked.`);
    const disputedIntel = scopedIntel.filter((i) => i.verification === "disputed");
    if (disputedIntel.length > 0) warnings.push(`${disputedIntel.length} intelligence record(s) are marked disputed.`);
    if (cpAge !== null && cpAge > 168) warnings.push(`Latest checkpoint is ${cpAge}h old (>7 days).`);
    const unverifiedStrictRules = scopedIntel.filter((i) => i.kind === "rule" && i.precedence === "strict" && i.verification === "unverified");
    if (unverifiedStrictRules.length > 0) warnings.push(`${unverifiedStrictRules.length} proposed strict rule(s) await owner activation.`);

    const nextRecommendedAction =
      latestHandoff?.nextSteps[0] ??
      remainingWork.find((t) => t.status === "in_progress")?.title ??
      remainingWork.find((t) => t.status === "ready")?.title ??
      "No remaining tasks — review project status or add next milestone.";

    const bundleBase = {
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
        objective: project.objective,
        status: project.status,
        priority: project.priority,
        requirements: project.requirements,
        specifications: project.specifications,
        repoRefs: project.repoRefs,
      },
      activeMilestone,
      completedWork,
      remainingWork,
      latestCheckpoint,
      latestHandoff,
      decisions,
      rules,
      skills,
      mistakes,
      knowledge,
      artifacts: artifacts.slice(0, 20).map((a) => ({ id: a.id, name: a.name, location: a.location, pathOrUrl: a.pathOrUrl, checksum: a.checksum })),
      nextRecommendedAction,
      warnings,
      freshness: {
        syncSeq: wsHealth.syncSeq,
        latestCheckpointAgeHours: cpAge,
        latestHandoffAgeHours: hofAge,
        unresolvedConflicts: wsHealth.counts.conflicts,
      },
      generatedAt: nowIso(),
    };
    return { ...bundleBase, tokenEstimate: estimateTokens(bundleBase) };
  }

  // -------------------------------------------------------------------------
  // Assistants, Approvals, Automations, Artifacts, Audit, Events, Sync
  // -------------------------------------------------------------------------
  async listAssistants(): Promise<AssistantRecord[]> {
    if (this.isPg) return (await pgListEntitiesByTypes<AssistantRecord>({ entityTypes: ["assistant"] })).map((r) => r.payload);
    await this.init();
    return this.data.assistants;
  }

  async upsertAssistant(
    input: {
      id?: string;
      name: string;
      host: string;
      integrationType?: AssistantRecord["integrationType"];
      status?: AssistantStatus;
      capabilities?: string[];
      assignedProjectIds?: string[];
      permissions?: string[];
      integrationVersion?: string;
      runtimeVersion?: string | null;
      activeTaskId?: string | null;
      recentFailures?: string[];
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<AssistantRecord> {
    const at = nowIso();
    const id = input.id ?? `ast_${slugify(input.name)}`;

    if (this.isPg) {
      return pgTransaction(async (client) => {
        const existingRow = await pgGetEntityById<AssistantRecord>("assistant", id, { client, forUpdate: true });
        const record: AssistantRecord = existingRow
          ? {
              ...existingRow.payload,
              name: input.name ? input.name.trim() : existingRow.payload.name,
              host: input.host ? input.host.trim() : existingRow.payload.host,
              status: input.status ?? existingRow.payload.status,
              capabilities: input.capabilities ?? existingRow.payload.capabilities,
              assignedProjectIds: input.assignedProjectIds ?? existingRow.payload.assignedProjectIds,
              permissions: input.permissions ?? existingRow.payload.permissions,
              activeTaskId: input.activeTaskId !== undefined ? input.activeTaskId : existingRow.payload.activeTaskId,
              recentFailures: input.recentFailures ?? existingRow.payload.recentFailures,
              lastActivityAt: at,
              updatedAt: at,
            }
          : {
              id,
              name: input.name.trim(),
              host: input.host.trim(),
              integrationType: input.integrationType ?? "mcp",
              status: input.status ?? "registered",
              capabilities: input.capabilities ?? [],
              assignedProjectIds: input.assignedProjectIds ?? [],
              permissions: input.permissions ?? ["project:read", "knowledge:read"],
              lastActivityAt: null,
              integrationVersion: input.integrationVersion ?? "1.0.0",
              runtimeVersion: input.runtimeVersion ?? null,
              activeTaskId: input.activeTaskId ?? null,
              recentFailures: input.recentFailures ?? [],
              tokenUsage: null,
              createdAt: at,
              updatedAt: at,
            };
        await pgCommitEntityTx(client, {
          entityType: "assistant",
          entityId: record.id,
          projectId: null,
          op: "upsert",
          version: (existingRow?.version ?? 0) + 1,
          payload: record as unknown as Record<string, unknown>,
          eventType: record.status === "disconnected" ? "assistant.disconnected" : "assistant.updated",
          principal,
        });
        return record;
      });
    }

    await this.init();
    let record = this.data.assistants.find((a) => a.id === id);
    if (!record) {
      record = {
        id,
        name: input.name.trim(),
        host: input.host.trim(),
        integrationType: input.integrationType ?? "mcp",
        status: input.status ?? "registered",
        capabilities: input.capabilities ?? [],
        assignedProjectIds: input.assignedProjectIds ?? [],
        permissions: input.permissions ?? ["project:read", "knowledge:read"],
        lastActivityAt: null,
        integrationVersion: input.integrationVersion ?? "1.0.0",
        runtimeVersion: input.runtimeVersion ?? null,
        activeTaskId: input.activeTaskId ?? null,
        recentFailures: input.recentFailures ?? [],
        tokenUsage: null,
        createdAt: at,
        updatedAt: at,
      };
      this.data.assistants.push(record);
    } else {
      if (input.name) record.name = input.name.trim();
      if (input.host) record.host = input.host.trim();
      if (input.status) record.status = input.status;
      if (input.capabilities) record.capabilities = input.capabilities;
      if (input.assignedProjectIds) record.assignedProjectIds = input.assignedProjectIds;
      if (input.permissions) record.permissions = input.permissions;
      if (input.activeTaskId !== undefined) record.activeTaskId = input.activeTaskId;
      if (input.recentFailures) record.recentFailures = input.recentFailures;
      record.lastActivityAt = at;
      record.updatedAt = at;
    }
    this.recordSyncAndEvent("assistant", record.id, null, "upsert", 1, record, record.status === "disconnected" ? "assistant.disconnected" : "assistant.updated", principal.id);
    await this.persist();
    return record;
  }

  async listApprovals(): Promise<ApprovalRequest[]> {
    if (this.isPg) return (await pgListEntitiesByTypes<ApprovalRequest>({ entityTypes: ["approval"] })).map((r) => r.payload);
    await this.init();
    return this.data.approvals;
  }

  async createApproval(
    input: { projectId?: string | null; title: string; rationale: string; action: string; riskLevel?: ApprovalRequest["riskLevel"] },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<ApprovalRequest> {
    const approval: ApprovalRequest = {
      id: makeId("apr"),
      projectId: input.projectId ?? null,
      title: input.title.trim(),
      rationale: redactSecrets(input.rationale.trim()),
      action: redactSecrets(input.action.trim()),
      riskLevel: input.riskLevel ?? "medium",
      requestedBy: principal.name,
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: nowIso(),
    };
    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "approval",
          entityId: approval.id,
          projectId: approval.projectId,
          op: "upsert",
          version: 1,
          payload: approval as unknown as Record<string, unknown>,
          eventType: "approval.requested",
          principal,
        });
        return approval;
      });
    }
    await this.init();
    this.data.approvals.unshift(approval);
    this.recordSyncAndEvent("approval", approval.id, approval.projectId, "upsert", 1, approval, "approval.requested", principal.id);
    await this.persist();
    return approval;
  }

  async decideApproval(
    id: string,
    decision: "approved" | "rejected",
    note: string | null,
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<ApprovalRequest> {
    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<ApprovalRequest>("approval", id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Approval not found: ${id}`, 404);
        const approval = structuredClone(row.payload);
        approval.status = decision;
        approval.decidedBy = principal.name;
        approval.decidedAt = nowIso();
        approval.decisionNote = note;
        await pgCommitEntityTx(client, {
          entityType: "approval",
          entityId: approval.id,
          projectId: approval.projectId,
          op: "upsert",
          version: row.version + 1,
          payload: approval as unknown as Record<string, unknown>,
          principal,
          auditAction: `approval.${decision}`,
          auditDetail: approval.title,
        });
        return approval;
      });
    }
    await this.init();
    const approval = this.data.approvals.find((a) => a.id === id);
    if (!approval) throw new WorkspaceError("NOT_FOUND", `Approval not found: ${id}`, 404);
    approval.status = decision;
    approval.decidedBy = principal.name;
    approval.decidedAt = nowIso();
    approval.decisionNote = note;
    this.recordAudit(principal, `approval.${decision}`, "approval", approval.id, approval.projectId, "ok", approval.title);
    await this.persist();
    return approval;
  }

  async listAutomations(): Promise<AutomationRule[]> {
    if (this.isPg) return (await pgListEntitiesByTypes<AutomationRule>({ entityTypes: ["automation"] })).map((r) => r.payload);
    await this.init();
    return this.data.automations;
  }

  async createAutomation(
    input: { name: string; eventType: string; actionType: AutomationRule["actionType"]; target: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<AutomationRule> {
    const at = nowIso();
    const rule: AutomationRule = {
      id: makeId("aut"),
      name: input.name.trim(),
      eventType: input.eventType.trim(),
      actionType: input.actionType,
      target: input.target.trim(),
      enabled: true,
      maxDepth: 1,
      lastRunAt: null,
      runCount: 0,
      failureCount: 0,
      createdAt: at,
      updatedAt: at,
    };
    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "automation",
          entityId: rule.id,
          projectId: null,
          op: "upsert",
          version: 1,
          payload: rule as unknown as Record<string, unknown>,
          principal,
          auditAction: "automation.create",
          auditDetail: `Created automation ${rule.name}`,
        });
        return rule;
      });
    }
    await this.init();
    this.data.automations.push(rule);
    this.recordAudit(principal, "automation.create", "automation", rule.id, null, "ok", `Created automation ${rule.name}`);
    await this.persist();
    return rule;
  }

  async toggleAutomation(id: string, enabled: boolean, principal: Principal = OWNER_PRINCIPAL): Promise<AutomationRule> {
    if (this.isPg) {
      return pgTransaction(async (client) => {
        const row = await pgGetEntityById<AutomationRule>("automation", id, { client, forUpdate: true });
        if (!row) throw new WorkspaceError("NOT_FOUND", `Automation not found: ${id}`, 404);
        const rule = structuredClone(row.payload);
        rule.enabled = enabled;
        rule.updatedAt = nowIso();
        await pgCommitEntityTx(client, {
          entityType: "automation",
          entityId: rule.id,
          projectId: null,
          op: "upsert",
          version: row.version + 1,
          payload: rule as unknown as Record<string, unknown>,
          principal,
          auditAction: "automation.toggle",
          auditDetail: `${enabled ? "Enabled" : "Paused"} ${rule.name}`,
        });
        return rule;
      });
    }
    await this.init();
    const rule = this.data.automations.find((r) => r.id === id);
    if (!rule) throw new WorkspaceError("NOT_FOUND", `Automation not found: ${id}`, 404);
    rule.enabled = enabled;
    rule.updatedAt = nowIso();
    this.recordAudit(principal, "automation.toggle", "automation", rule.id, null, "ok", `${enabled ? "Enabled" : "Paused"} ${rule.name}`);
    await this.persist();
    return rule;
  }

  async listArtifacts(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<ArtifactRecord[]> {
    const raw = this.isPg
      ? (await pgListEntitiesByTypes<ArtifactRecord>({ entityTypes: ["artifact"], projectId })).map((r) => r.payload)
      : (await this.init(), this.data.artifacts);
    return raw
      .filter((a) => !projectId || a.projectId === projectId)
      .filter((a) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(a.projectId));
  }

  async registerArtifact(
    input: {
      id?: string;
      projectId: string;
      name: string;
      kind?: ArtifactRecord["kind"];
      location: ArtifactLocation;
      pathOrUrl: string;
      checksum?: string | null;
      sizeBytes?: number | null;
      mimeType?: string | null;
      branch?: string | null;
      commitSha?: string | null;
      prNumber?: number | null;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<ArtifactRecord> {
    await this.getProject(input.projectId, principal);
    const safePath = sanitizePathOrUrl(input.pathOrUrl);
    const art: ArtifactRecord = {
      id: input.id?.trim() || makeId("art"),
      projectId: input.projectId,
      name: input.name.trim(),
      kind: input.kind ?? "artifact",
      location: input.location,
      pathOrUrl: safePath,
      checksum: input.checksum ?? null,
      sizeBytes: input.sizeBytes ?? null,
      mimeType: input.mimeType ?? null,
      branch: input.branch ?? null,
      commitSha: input.commitSha ?? null,
      prNumber: input.prNumber ?? null,
      version: 1,
      recordedBy: principal.name,
      createdAt: nowIso(),
    };
    if (this.isPg) {
      return pgTransaction(async (client) => {
        await pgCommitEntityTx(client, {
          entityType: "artifact",
          entityId: art.id,
          projectId: art.projectId,
          op: "upsert",
          version: 1,
          payload: art as unknown as Record<string, unknown>,
          eventType: "artifact.registered",
          principal,
        });
        return art;
      });
    }
    await this.init();
    this.data.artifacts.unshift(art);
    this.recordSyncAndEvent("artifact", art.id, art.projectId, "upsert", 1, art, "artifact.registered", principal.id);
    await this.persist();
    return art;
  }

  async listAudit(limit = 100): Promise<AuditEntry[]> {
    if (this.isPg) return pgListAudit(limit);
    await this.init();
    return this.data.auditLog.slice(0, Math.min(500, Math.max(1, limit)));
  }

  async listEvents(limit = 50): Promise<WorkspaceEvent[]> {
    if (this.isPg) return pgListEvents(limit);
    await this.init();
    return this.data.events.slice(0, Math.min(200, Math.max(1, limit)));
  }

  // -------------------------------------------------------------------------
  // Unified Bidirectional Entity Sync (PostgreSQL & File/Memory parity)
  // -------------------------------------------------------------------------
  async getSyncState(sinceSeq = 0, opts: { headOnly?: boolean; limit?: number; maxBytes?: number } = {}, principal: Principal = OWNER_PRINCIPAL) {
    assertWorkspaceSync(principal, "read");
    if (this.isPg) {
      return pgPullSyncChanges({ sinceSeq, headOnly: opts.headOnly, limit: opts.limit, maxBytes:opts.maxBytes });
    }
    await this.init();
    if (opts.headOnly) {
      return {
        schemaVersion: 2,
        currentSeq: this.data.syncSeq,
        changes: [],
        conflicts: [],
        updatedAt: this.data.updatedAt,
      };
    }
    if (sinceSeq < (this.data.historyAvailableFrom ?? 0)) throw new WorkspaceError("RECOVERY_HISTORY_GAP", "The requested recovery history is incomplete; restore a verified snapshot first.", 409);
    const changes = this.data.syncChanges.filter((c) => c.seq > sinceSeq);
    return {
      schemaVersion: 2,
      currentSeq: this.data.syncSeq,
      nextSeq: opts.limit && changes.length > opts.limit ? changes[opts.limit-1]!.seq : this.data.syncSeq,
      hasMore: Boolean(opts.limit && changes.length > opts.limit),
      changes: opts.limit ? changes.slice(0, opts.limit) : changes,
      conflicts: this.data.syncConflicts,
      updatedAt: this.data.updatedAt,
    };
  }

  async pushSyncChanges(
    deviceId: string,
    changes: IncomingSyncChange[],
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ accepted: number; skippedDuplicate?: number; conflicts: SyncConflict[]; currentSeq: number }> {
    assertWorkspaceSync(principal, "write");
    const writable: Record<string,string> = {project:"project:write", task:"task:write",document:"knowledge:write",graph_node:"knowledge:write",graph_edge:"knowledge:write",
      channel:"channels:write",message:"channels:write",database:"databases:write",handoff:"continuity:write",
      checkpoint:"continuity:write",artifact:"files:write",skill:"knowledge:write",rule:"rules:propose"};
    for (const c of changes) {
      const type = canonicalEntityType(c.entityType, c.payload);
      const scope = writable[type] || nativeScope(type,"write") || (isIntelligenceEntityType(type) ? "memory:write" : null);
      if(nativeScope(type,"write")&&!this.isPg)throw new WorkspaceError("STORAGE_UNAVAILABLE","Native recovery requires the PostgreSQL workspace.",503);
      if (typeof scope !== "string") throw new WorkspaceError("VALIDATION", "Unsupported raw sync entity type; use its dedicated operation.", 400);
      assertScope(principal, scope);
      if (type === "project" && c.op === "delete") assertScope(principal, "project:delete");
      if (type === "rule" && (c.op === "delete" || ["strict","hard"].includes(String(c.payload?.precedence ?? c.payload?.enforcement)) && c.payload?.verification !== "unverified")) assertScope(principal, "rules:activate_hard");
      if (!c.entityId || (c.baseVersion !== undefined && (!Number.isSafeInteger(c.baseVersion) || c.baseVersion < 0)))
        throw new WorkspaceError("VALIDATION","Invalid entity ID or base version.",400);
    }
    if (this.isPg) {
      return pgPushSyncChanges({ deviceId, changes, principal });
    }

    await this.init();
    const conflicts: SyncConflict[] = [];
    let accepted = 0;
    let skippedDuplicate = 0;
    const now = nowIso();

    for (const c of changes) {
      const op = c.op === "delete" ? "delete" : "upsert";
      const baseVersion = typeof c.baseVersion === "number" ? c.baseVersion : 0;
      const rawPayload = c.payload && typeof c.payload === "object" ? c.payload : {};
      const norm = normalizeIncomingEntity(c.entityType, c.entityId, { ...rawPayload, projectId: c.projectId ?? rawPayload.projectId }, now);
      const et = norm.canonicalType;

      const recordConflict = (remoteVersion: number, label: string) => {
        const conflict: SyncConflict = {
          id: makeId("cnf"),
          entityType: et,
          entityId: c.entityId,
          localVersion: baseVersion,
          remoteVersion,
          deviceId,
          reason: `Offline ${label} edit based on v${baseVersion} conflicts with server v${remoteVersion}`,
          resolved: false,
          resolution: null,
          createdAt: nowIso(),
        };
        this.data.syncConflicts.unshift(conflict);
        conflicts.push(conflict);
      };

      const prior=[...this.data.syncChanges].reverse().find(x=>x.entityId===c.entityId && x.entityType===et);
      if (c.clientMutationId && this.data.syncChanges.some(x=>x.deviceId===deviceId && x.clientMutationId===c.clientMutationId)) { skippedDuplicate++;continue; }
      if (prior && baseVersion !== prior.version) { recordConflict(prior.version,et); continue; }
      const version=(prior?.version ?? 0)+1;
      if (et === "rule" && prior?.payload && (prior.payload as Record<string,unknown>).precedence === "strict" && (prior.payload as Record<string,unknown>).verification !== "unverified") assertScope(principal, "rules:activate_hard");
      if (et === "task" && (rawPayload.claim || this.data.tasks.some(t=>t.id===c.entityId && t.claim && Date.parse(t.claim.expiresAt)>Date.now()))) throw new WorkspaceError("CONFLICT","Use the task API for active leases.",409);
      const before=this.data.syncSeq;
      if (et === "project") {
        const idx = this.data.projects.findIndex((p) => p.id === c.entityId);
        const existing = idx >= 0 ? this.data.projects[idx]! : null;
        if (existing && baseVersion !== existing.version) {
          recordConflict(existing.version, "project");
          continue;
        }
        if (op === "delete") {
          if (existing) {
            existing.deletedAt = now;
            existing.archived = true;
            existing.version += 1;
            this.recordSyncAndEvent("project", existing.id, existing.id, "delete", existing.version, { id: existing.id, deletedAt: now }, "project.deleted", principal.id, deviceId);
            accepted += 1;
          }
          continue;
        }
        if (existing) {
          await this.updateProject(existing.id, rawPayload as never, principal);
        } else {
          const p = norm.payload as unknown as Project;
          this.data.projects.push(p);
          this.recordSyncAndEvent("project", p.id, p.id, "upsert", p.version, p, "project.created", principal.id, deviceId);
        }
        accepted += 1;
      } else if (et === "task") {
        const idx = this.data.tasks.findIndex((t) => t.id === c.entityId);
        const existing = idx >= 0 ? this.data.tasks[idx]! : null;
        if (existing && baseVersion !== existing.version) {
          recordConflict(existing.version, "task");
          continue;
        }
        if (op === "delete") {
          if (idx >= 0) this.data.tasks.splice(idx, 1);
          this.recordSyncAndEvent("task", c.entityId, norm.projectId, "delete", (existing?.version ?? 0) + 1, { id: c.entityId, deletedAt: now }, "task.deleted", principal.id, deviceId);
          accepted += 1;
          continue;
        }
        if (existing) {
          await this.updateTask(existing.id, rawPayload as never, principal);
        } else {
          const t = norm.payload as unknown as Task;
          this.data.tasks.push(t);
          this.recordSyncAndEvent("task", t.id, t.projectId, "upsert", t.version, t, "task.created", principal.id, deviceId);
        }
        accepted += 1;
      } else if (et === "document") {
        const idx = this.data.docs.findIndex((d) => d.id === c.entityId);
        const existing = idx >= 0 ? this.data.docs[idx]! : null;
        if (existing && baseVersion !== existing.currentVersion) {
          recordConflict(existing.currentVersion, "document");
          continue;
        }
        if (op === "delete") {
          if (idx >= 0) this.data.docs.splice(idx, 1);
          this.recordSyncAndEvent("document", c.entityId, norm.projectId, "delete", (existing?.currentVersion ?? 0) + 1, { id: c.entityId, deletedAt: now }, "knowledge.deleted", principal.id, deviceId);
          accepted += 1;
          continue;
        }
        const doc = norm.payload as unknown as KnowledgeDoc;
        if (idx >= 0) this.data.docs[idx] = { ...doc, currentVersion: existing!.currentVersion + 1 };
        else this.data.docs.push(doc);
        this.recordSyncAndEvent("document", doc.id, doc.projectId, "upsert", doc.currentVersion, doc, "knowledge.updated", principal.id, deviceId);
        accepted += 1;
      } else if (isIntelligenceEntityType(et)) {
        const idx = this.data.intelligence.findIndex((i) => i.id === c.entityId);
        const existing = idx >= 0 ? this.data.intelligence[idx]! : null;
        if (existing && baseVersion !== existing.version) {
          recordConflict(existing.version, et);
          continue;
        }
        if (op === "delete") {
          if (idx >= 0) this.data.intelligence.splice(idx, 1);
          this.recordSyncAndEvent(et, c.entityId, norm.projectId, "delete", (existing?.version ?? 0) + 1, { id: c.entityId, deletedAt: now }, "knowledge.deleted", principal.id, deviceId);
          accepted += 1;
          continue;
        }
        const item = norm.payload as unknown as IntelligenceItem;
        if (idx >= 0) this.data.intelligence[idx] = { ...item, version: existing!.version + 1 };
        else this.data.intelligence.push(item);
        this.recordSyncAndEvent(et, item.id, item.projectId, "upsert", item.version, item, "knowledge.updated", principal.id, deviceId);
        accepted += 1;
      } else if (et === "handoff") {
        const idx = this.data.handoffs.findIndex((h) => h.id === c.entityId);
        if (op === "delete") {
          if (idx >= 0) this.data.handoffs.splice(idx, 1);
        } else {
          const h = norm.payload as unknown as Handoff;
          if (idx >= 0) this.data.handoffs[idx] = h;
          else this.data.handoffs.unshift(h);
        }
        this.recordSyncAndEvent("handoff", c.entityId, norm.projectId, op, 1, norm.payload, "handoff.created", principal.id, deviceId);
        accepted += 1;
      } else if (et === "checkpoint") {
        const idx = this.data.checkpoints.findIndex((cp) => cp.id === c.entityId);
        if (op === "delete") {
          if (idx >= 0) this.data.checkpoints.splice(idx, 1);
        } else {
          const cp = norm.payload as unknown as Checkpoint;
          if (idx >= 0) this.data.checkpoints[idx] = cp;
          else this.data.checkpoints.unshift(cp);
        }
        this.recordSyncAndEvent("checkpoint", c.entityId, norm.projectId, op, 1, norm.payload, "checkpoint.created", principal.id, deviceId);
        accepted += 1;
      } else if (et === "channel") {
        const idx = this.data.channels.findIndex((ch) => ch.id === c.entityId);
        if (op === "delete") {
          if (idx >= 0) this.data.channels.splice(idx, 1);
        } else {
          const ch = norm.payload as unknown as Channel;
          if (idx >= 0) this.data.channels[idx] = ch;
          else this.data.channels.push(ch);
        }
        this.recordSyncAndEvent("channel", c.entityId, norm.projectId, op, 1, norm.payload, "channel.created", principal.id, deviceId);
        accepted += 1;
      } else if (et === "message") {
        const idx = this.data.messages.findIndex((m) => m.id === c.entityId);
        if (op === "delete") {
          if (idx >= 0) this.data.messages[idx]!.deletedAt = now;
        } else {
          const m = norm.payload as unknown as ChannelMessage;
          if (idx >= 0) this.data.messages[idx] = m;
          else this.data.messages.push(m);
        }
        this.recordSyncAndEvent("message", c.entityId, norm.projectId, op, 1, norm.payload, "channel.message", principal.id, deviceId);
        accepted += 1;
      } else if (et === "database") {
        const idx = this.data.databases.findIndex((d) => d.id === c.entityId);
        if (op === "delete") {
          if (idx >= 0) this.data.databases.splice(idx, 1);
        } else {
          const db = norm.payload as unknown as StructuredDatabase;
          if (idx >= 0) this.data.databases[idx] = db;
          else this.data.databases.push(db);
        }
        this.recordSyncAndEvent("database", c.entityId, norm.projectId, op, 1, norm.payload, "database.updated", principal.id, deviceId);
        accepted += 1;
      } else if (et === "artifact") {
        const idx = this.data.artifacts.findIndex((a) => a.id === c.entityId);
        if (op === "delete") {
          if (idx >= 0) this.data.artifacts.splice(idx, 1);
        } else {
          const art = norm.payload as unknown as ArtifactRecord;
          if (idx >= 0) this.data.artifacts[idx] = art;
          else this.data.artifacts.unshift(art);
        }
        this.recordSyncAndEvent("artifact", c.entityId, norm.projectId, op, 1, norm.payload, "artifact.registered", principal.id, deviceId);
        accepted += 1;
      } else if (et === "graph_node" || et === "graph_edge") {
        this.recordSyncAndEvent(et,c.entityId,norm.projectId,op,version,norm.payload,"knowledge.updated",principal.id,deviceId);
        accepted++;
      } else {
        throw new WorkspaceError("VALIDATION","Unsupported raw sync type.",400);
      }
      if (this.data.syncSeq>before) {
        const last=this.data.syncChanges[this.data.syncChanges.length-1]!;
        last.version=version;
        last.deviceId=deviceId;
        if(c.clientMutationId) last.clientMutationId=c.clientMutationId;
      }
    }
    await this.persist();
    return { accepted, skippedDuplicate, conflicts, currentSeq: this.data.syncSeq };
  }

  async resolveConflict(id: string, resolution: "keep_server" | "accept_client" | "merged"): Promise<SyncConflict> {
    if (this.isPg) return pgResolveConflict(id, resolution);
    await this.init();
    const conflict = this.data.syncConflicts.find((c) => c.id === id);
    if (!conflict) throw new WorkspaceError("NOT_FOUND", `Conflict not found: ${id}`, 404);
    conflict.resolved = true;
    conflict.resolution = resolution;
    await this.persist();
    return conflict;
  }

  // -------------------------------------------------------------------------
  // Global Search (indexed PostgreSQL GIN FTS in pg mode, token scoring in local mode)
  // -------------------------------------------------------------------------
  async search(
    query: string,
    opts: { projectId?: string; types?: string[]; limit?: number } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<GlobalSearchResult[]> {
    if (this.isPg) {
      return pgSearchEntities(query, {
        projectId: opts.projectId,
        types: opts.types,
        allowedProjectIds: principal.allowedProjectIds,
        allowedNativeKinds:NATIVE_KINDS.filter(k=>principal.scopes.includes("*")||principal.scopes.includes(nativeScope(k,"read")!)),
        limit: opts.limit,
      });
    }
    await this.init();
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const allowedTypes = opts.types?.length ? new Set(opts.types) : null;
    const results: GlobalSearchResult[] = [];
    const push = (r: GlobalSearchResult) => {
      if (allowedTypes && !allowedTypes.has(r.type)) return;
      if (opts.projectId && r.projectId !== opts.projectId) return;
      if (r.projectId && principal.allowedProjectIds !== null && !principal.allowedProjectIds.includes(r.projectId)) return;
      results.push(r);
    };
    const score = (title: string, body: string) => {
      const t = title.toLowerCase();
      const b = body.toLowerCase();
      if (t === q) return 100;
      if (t.startsWith(q)) return 85;
      if (t.includes(q)) return 70;
      if (b.includes(q)) return 40;
      return 0;
    };

    for (const p of this.data.projects) {
      if (p.deletedAt) continue;
      const s = score(p.name, `${p.description} ${p.objective} ${p.tags.join(" ")}`);
      if (s) push({ id: p.id, type: "project", title: p.name, snippet: p.objective || p.description, projectId: p.id, href: `/projects/${p.id}`, score: s, updatedAt: p.updatedAt });
    }
    for (const t of this.data.tasks) {
      const s = score(`${t.key} ${t.title}`, `${t.description} ${t.labels.join(" ")}`);
      if (s) push({ id: t.id, type: "task", title: `${t.key} · ${t.title}`, snippet: t.description.slice(0, 120), projectId: t.projectId, href: `/tasks?task=${t.id}`, score: s, updatedAt: t.updatedAt });
    }
    for (const d of this.data.docs) {
      const s = score(d.title, `${d.content} ${d.tags.join(" ")}`);
      if (s) push({ id: d.id, type: "doc", title: d.title, snippet: d.content.slice(0, 120), projectId: d.projectId, href: `/knowledge?doc=${d.id}`, score: s, updatedAt: d.updatedAt });
    }
    for (const i of this.data.intelligence) {
      if (i.verification === "superseded") continue;
      const s = score(i.title, `${i.content} ${i.summary} ${i.tags.join(" ")}`);
      if (s) {
        const href = i.kind === "memory" ? "/memory" : i.kind === "rule" ? "/rules" : i.kind === "skill" ? "/skills" : i.kind === "software" || i.kind === "mistake" || i.kind === "solution" ? "/intelligence/software" : "/intelligence/domain";
        push({ id: i.id, type: i.kind as GlobalSearchResult["type"], title: i.title, snippet: i.summary, projectId: i.projectId, href, score: s, updatedAt: i.updatedAt });
      }
    }
    for (const db of this.data.databases) {
      const s = score(db.name, db.description);
      if (s) push({ id: db.id, type: "database", title: db.name, snippet: `${db.records.length} records`, projectId: db.projectId, href: `/databases?id=${db.id}`, score: s, updatedAt: db.updatedAt });
    }
    for (const m of this.data.messages) {
      if (m.deletedAt) continue;
      const s = score(m.body.slice(0, 60), m.body);
      if (s) push({ id: m.id, type: "message", title: `${m.authorName}: ${m.body.slice(0, 50)}`, snippet: m.body.slice(0, 120), projectId: m.linkedProjectId, href: `/channels?channel=${m.channelId}`, score: s, updatedAt: m.createdAt });
    }
    for (const h of this.data.handoffs) {
      const s = score(`${h.sourceAssistant} handoff`, `${h.currentState} ${h.nextSteps.join(" ")}`);
      if (s) push({ id: h.id, type: "handoff", title: `Handoff v${h.version} · ${h.sourceAssistant}`, snippet: h.currentState.slice(0, 120), projectId: h.projectId, href: `/projects/${h.projectId}?tab=handoffs`, score: s, updatedAt: h.createdAt });
    }
    for (const a of this.data.artifacts) {
      const s = score(a.name, a.pathOrUrl);
      if (s) push({ id: a.id, type: "artifact", title: a.name, snippet: `${a.location} · ${a.pathOrUrl}`, projectId: a.projectId, href: `/files?project=${a.projectId}`, score: s, updatedAt: a.createdAt });
    }

    return results
      .sort((a, b) => b.score - a.score || Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, Math.min(100, opts.limit ?? 30));
  }

  // -------------------------------------------------------------------------
  // Backup Snapshot Export & Isolated Restore Verification
  // -------------------------------------------------------------------------
  async exportSnapshot(): Promise<SnapshotEnvelope> {
    let copy: WorkspaceStateData;
    if (this.isPg) {
      // A single MVCC snapshot, not independently capped UI listings. No credential,
      // invitation, connection or file-byte tables are queried.
      copy = await pgReadTransaction(async client => {
        await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
        const ws = DEFAULT_WORKSPACE_ID;
        const meta = (await client.query("SELECT sync_seq,task_counters,saved_searches,updated_at FROM workspaces WHERE id=$1",[ws])).rows[0];
        if (!meta) throw new WorkspaceError("NOT_FOUND","Workspace not found",404);
        const snapshot=emptyWorkspaceState();
        const kinds: Record<string,keyof WorkspaceStateData> = {project:"projects",milestone:"milestones",task:"tasks",document:"docs",database:"databases",channel:"channels",message:"messages",checkpoint:"checkpoints",handoff:"handoffs",assistant:"assistants",approval:"approvals",automation:"automations",artifact:"artifacts"};
        for (const kind of INTELLIGENCE_ENTITY_TYPES) kinds[kind]="intelligence";
        const allowed=[...Object.keys(kinds),...NATIVE_KINDS,"graph_node","graph_edge","project_link","relationship","action"];
        const entities=await client.query("SELECT entity_type,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE workspace_id=$1 AND NOT deleted AND entity_type=ANY($2::text[]) ORDER BY entity_type,entity_id",[ws, Object.keys(kinds)]);
        for(const key of new Set(Object.values(kinds))) (snapshot[key] as unknown[]).length=0;
        for(const row of entities.rows) (snapshot[kinds[row.entity_type]!] as unknown[]).push(row.payload);
        snapshot.syncSeq=Number(meta.sync_seq); snapshot.taskCounters=meta.task_counters; snapshot.savedSearches=meta.saved_searches; snapshot.updatedAt=meta.updated_at.toISOString();
        // Graph semantics travel in the same journal as tasks and projects, never in a UI layout blob.
        snapshot.syncChanges=(await client.query("SELECT seq,entity_type,entity_id,project_id,op,version,device_id,client_mutation_id,created_at,COALESCE(payload_exact,payload::json) AS payload FROM sync_changes WHERE workspace_id=$1 AND entity_type=ANY($2::text[]) ORDER BY seq",[ws,allowed])).rows.map(r=>({
          seq:Number(r.seq),entityType:r.entity_type,entityId:r.entity_id,projectId:r.project_id,op:r.op,version:r.version,
          deviceId:r.device_id,clientMutationId:r.client_mutation_id ?? undefined,payload:r.payload,at:r.created_at.toISOString()
        }));
        snapshot.syncConflicts=(await client.query("SELECT id,entity_id,entity_type,base_version,server_version,device_id,resolved,resolution,duplicate_of,created_at FROM sync_conflicts WHERE workspace_id=$1 AND entity_type=ANY($2::text[]) ORDER BY created_at DESC",[ws,allowed])).rows.map(r=>({
          id:r.id,entityId:r.entity_id,entityType:r.entity_type,localVersion:r.base_version,remoteVersion:r.server_version,deviceId:r.device_id,
          ...(r.duplicate_of?{duplicateOf:r.duplicate_of}:{}),reason:"Concurrent update",resolved:r.resolved,resolution:r.resolution,createdAt:r.created_at.toISOString()
        }));
        snapshot.events=(await client.query("SELECT * FROM workspace_events WHERE workspace_id=$1 ORDER BY at DESC",[ws])).rows.map(r=>({id:r.id,type:r.event_type,projectId:r.project_id,actorId:r.actor_id,payload:r.payload,at:r.at.toISOString()}));
        snapshot.auditLog=(await client.query("SELECT * FROM audit_log WHERE workspace_id=$1 ORDER BY at DESC",[ws])).rows.map(r=>({id:r.id,correlationId:r.correlation_id,actorId:r.actor_id,actorName:r.actor_name,action:r.action,resourceType:r.resource_type,resourceId:r.resource_id,projectId:r.project_id,outcome:r.outcome,detail:redactSecrets(r.detail),at:r.at.toISOString()}));
        return snapshot;
      });
    } else {
      await this.init();
      copy = structuredClone(this.data);
      delete copy.connections; delete copy.oauthCodes; delete copy.oauthClients;
    }
    const checksum = sha256Hex(JSON.stringify(copy));
    return {
      format: "unrift-workspace-snapshot",
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      createdAt: nowIso(),
      checksum,
      data: copy,
    };
  }

  static verifySnapshot(envelope: SnapshotEnvelope): boolean {
    if (!envelope || envelope.format !== "unrift-workspace-snapshot") return false;
    return sha256Hex(JSON.stringify(envelope.data)) === envelope.checksum;
  }

  /** Restores a verified snapshot into a NEW isolated directory/store; never overwrites active data. */
  static async restoreToIsolated(envelope: SnapshotEnvelope, isolatedFilePath: string): Promise<WorkspaceStore> {
    if (!WorkspaceStore.verifySnapshot(envelope)) {
      throw new WorkspaceError("INTEGRITY_ERROR", "Snapshot checksum verification failed", 400);
    }
    await mkdir(dirname(isolatedFilePath), { recursive:true });
    const reservation = await open(isolatedFilePath, "wx", 0o600);
    await reservation.close();
    const target = new WorkspaceStore({ filePath: isolatedFilePath, mode: "file", label: "Isolated restore" });
    target.data = structuredClone(envelope.data);
    target.initialized = true;
    await target.persist();
    return target;
  }

  async getGraph(principal: Principal = OWNER_PRINCIPAL) {
    const [projects, tasks, docs, intel, handoffs] = await Promise.all([
      this.listProjects(principal, false),
      this.listTasks({}, principal),
      this.listDocs({}, principal),
      this.listIntelligence({}, principal),
      this.listHandoffs(undefined, principal),
    ]);
    const nodes: { id: string; label: string; kind: string; projectId: string | null }[] = [];
    const edges: { from: string; to: string; label: string }[] = [];
    for (const p of projects) nodes.push({ id: p.id, label: p.name, kind: "project", projectId: p.id });
    for (const t of tasks) {
      nodes.push({ id: t.id, label: `${t.key} ${t.title.slice(0, 26)}`, kind: "task", projectId: t.projectId });
      edges.push({ from: t.projectId, to: t.id, label: "task" });
      for (const dep of t.dependencyIds) edges.push({ from: dep, to: t.id, label: "blocks" });
      for (const kid of t.relatedKnowledgeIds) edges.push({ from: kid, to: t.id, label: "informs" });
    }
    for (const d of docs) {
      nodes.push({ id: d.id, label: d.title.slice(0, 28), kind: "doc", projectId: d.projectId });
      if (d.projectId) edges.push({ from: d.projectId, to: d.id, label: "doc" });
      if (d.parentId) edges.push({ from: d.parentId, to: d.id, label: "child" });
    }
    for (const i of intel) {
      nodes.push({ id: i.id, label: i.title.slice(0, 28), kind: i.kind, projectId: i.projectId });
      if (i.projectId) edges.push({ from: i.projectId, to: i.id, label: i.kind });
    }
    for (const h of handoffs) {
      nodes.push({ id: h.id, label: `Handoff v${h.version}`, kind: "handoff", projectId: h.projectId });
      edges.push({ from: h.projectId, to: h.id, label: "handoff" });
    }
    return { nodes, edges };
  }

  async getAnalytics(principal: Principal = OWNER_PRINCIPAL) {
    const [projects, tasks, handoffs, checkpoints, docs, allIntel, databases, channels, approvals, assistants, wsHealth] =
      await Promise.all([
        this.listProjects(principal, true),
        this.listTasks({}, principal),
        this.listHandoffs(undefined, principal),
        this.listCheckpoints(undefined, principal),
        this.listDocs({}, principal),
        this.listIntelligence({ includeSuperseded: true }, principal),
        this.listDatabases(undefined, principal),
        this.listChannels(principal),
        this.listApprovals(),
        this.listAssistants(),
        this.health(),
      ]);
    const byStatus: Record<string, number> = {};
    for (const t of tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    const byPriority: Record<string, number> = {};
    for (const t of tasks) byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1;
    const done = tasks.filter((t) => t.status === "done" || t.status === "verified").length;
    const verified = tasks.filter((t) => t.evidence.some((e) => e.passed)).length;
    return {
      projects: {
        total: projects.length,
        active: projects.filter((p) => p.status === "active").length,
        archived: projects.filter((p) => p.archived).length,
      },
      tasks: {
        total: tasks.length,
        completed: done,
        verifiedWithEvidence: verified,
        blocked: tasks.filter((t) => t.status === "blocked").length,
        byStatus,
        byPriority,
      },
      ai: {
        registeredAssistants: assistants.length,
        connectedAssistants: assistants.filter((a) => ["connected", "available", "assigned", "running", "waiting"].includes(a.status)).length,
        runningAssistants: assistants.filter((a) => a.status === "running").length,
        handoffs: handoffs.length,
        checkpoints: checkpoints.length,
      },
      knowledge: {
        docs: docs.length,
        intelligence: allIntel.filter((i) => i.verification !== "superseded").length,
        superseded: allIntel.filter((i) => i.verification === "superseded").length,
        databases: databases.length,
        records: databases.reduce((sum, d) => sum + d.records.length, 0),
      },
      channels: {
        total: channels.length,
        messages: wsHealth.counts.messages,
      },
      approvalsPending: approvals.filter((a) => a.status === "pending").length,
      social: {
        connected: false,
        reason: "No YouTube or social analytics source is connected in this deployment.",
      },
      generatedAt: nowIso(),
    };
  }
}

export { join };
