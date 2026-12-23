import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
  type ProjectContextBundle,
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
const MAX_SYNC_CHANGES = 5000;

export function emptyWorkspaceState(): WorkspaceStateData {
  const now = new Date().toISOString();
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    syncSeq: 0,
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

export interface WorkspaceStoreOptions {
  /** If null, operates strictly in memory (e.g. isolated tests / mock mode). */
  filePath: string | null;
  mode: "file" | "memory" | "ephemeral";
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
  readonly mode: "file" | "memory" | "ephemeral";
  readonly label: string;
  private readonly filePath: string | null;
  private data: WorkspaceStateData;
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private lastLoadError: string | null = null;

  constructor(options: WorkspaceStoreOptions) {
    this.filePath = options.filePath;
    this.mode = options.mode;
    this.label = options.label ?? (options.filePath ? "Local durable store" : "In-memory store");
    this.data = emptyWorkspaceState();
  }

  async init(): Promise<void> {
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
      syncChanges: Array.isArray(raw.syncChanges) ? raw.syncChanges : [],
      syncConflicts: Array.isArray(raw.syncConflicts) ? raw.syncConflicts : [],
      events: Array.isArray(raw.events) ? raw.events : [],
      savedSearches: Array.isArray(raw.savedSearches) ? raw.savedSearches : [],
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt,
    };
  }

  private async persist(): Promise<void> {
    if (!this.filePath) return;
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
      entityType,
      entityId,
      projectId,
      op,
      version,
      deviceId,
      payload,
      at,
    };
    this.data.syncChanges.push(change);
    if (this.data.syncChanges.length > MAX_SYNC_CHANGES) {
      this.data.syncChanges.splice(0, this.data.syncChanges.length - MAX_SYNC_CHANGES);
    }
    this.data.events.unshift({
      id: `evt_${this.data.syncSeq}`,
      type: eventType,
      projectId,
      actorId,
      payload: { entityType, entityId, version, op },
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
            body: `Event \`${eventType}\` triggered for \`${entityType}:${entityId}\`.`,
            mentions: [],
            pinned: false,
            saved: false,
            clientEventId: `auto_${rule.id}_${this.data.syncSeq}`,
            linkedProjectId: projectId,
            linkedTaskId: entityType === "task" ? entityId : null,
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

  async health() {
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
        conflicts: this.data.syncConflicts.filter((c) => !c.resolved).length,
      },
      updatedAt: this.data.updatedAt,
      error: this.lastLoadError,
    };
  }

  // -------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------
  async listProjects(principal: Principal = OWNER_PRINCIPAL, includeArchived = false): Promise<Project[]> {
    await this.init();
    return this.data.projects
      .filter((p) => !p.deletedAt)
      .filter((p) => includeArchived || !p.archived)
      .filter((p) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(p.id))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async getProject(idOrSlug: string, principal: Principal = OWNER_PRINCIPAL): Promise<Project> {
    await this.init();
    const project = this.data.projects.find(
      (p) => !p.deletedAt && (p.id === idOrSlug || p.slug === idOrSlug),
    );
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
    await this.init();
    assertScope(principal, "project:write");
    const name = input.name.trim();
    if (!name) throw new WorkspaceError("VALIDATION", "Project name is required", 400);
    const slug = slugify(name);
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

    // Auto-create dedicated project channel.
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
    await this.init();
    assertScope(principal, "project:write");
    const project = await this.getProject(id, principal);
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
    this.recordSyncAndEvent("project", project.id, project.id, "upsert", project.version, project, "project.updated", principal.id);
    this.recordAudit(principal, "project.update", "project", project.id, project.id, "ok", `Updated project ${project.name} (v${project.version})`);
    await this.persist();
    return project;
  }

  async deleteProject(id: string, principal: Principal = OWNER_PRINCIPAL): Promise<Project> {
    await this.init();
    assertScope(principal, "project:delete");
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

  // -------------------------------------------------------------------------
  // Milestones
  // -------------------------------------------------------------------------
  async listMilestones(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<Milestone[]> {
    await this.init();
    return this.data.milestones
      .filter((m) => (!projectId || m.projectId === projectId))
      .filter((m) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(m.projectId))
      .sort((a, b) => a.order - b.order);
  }

  async createMilestone(
    input: { projectId: string; title: string; description?: string; dueDate?: string | null },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Milestone> {
    await this.init();
    await this.getProject(input.projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Milestone title is required", 400);
    const at = nowIso();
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
  // Tasks & Issues (with concurrency-safe lease claiming)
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
    await this.init();
    const now = Date.now();
    const q = filter.search?.trim().toLowerCase() ?? "";
    return this.data.tasks
      .filter((t) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(t.projectId))
      .filter((t) => (!filter.projectId || t.projectId === filter.projectId))
      .filter((t) => (!filter.status || t.status === filter.status))
      .filter((t) => (!filter.priority || t.priority === filter.priority))
      .filter((t) => (!filter.assignedAssistantId || t.assignedAssistantId === filter.assignedAssistantId))
      .filter((t) => (!filter.dueDate || (t.dueDate && t.dueDate.startsWith(filter.dueDate))))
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
    await this.init();
    const project = await this.getProject(input.projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Task title is required", 400);
    const nextNum = (this.data.taskCounters[project.id] ?? 0) + 1;
    this.data.taskCounters[project.id] = nextNum;
    const prefix = project.slug.replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase() || "TSK";
    const at = nowIso();
    const task: Task = {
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
    };
    this.data.tasks.push(task);
    this.recordSyncAndEvent("task", task.id, project.id, "upsert", 1, task, "task.created", principal.id);
    this.recordAudit(principal, "task.create", "task", task.id, project.id, "ok", `Created task ${task.key}: ${task.title}`);
    await this.persist();
    return task;
  }

  async claimTask(
    taskId: string,
    assistantId: string,
    assistantName: string,
    leaseMs = DEFAULT_LEASE_MS,
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task> {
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
    if (task.status === "backlog" || task.status === "ready") {
      task.status = "in_progress";
    }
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
    await this.init();
    const task = await this.getTask(taskId, principal);
    const now = Date.now();
    if (!task.claim || task.claim.leaseToken !== leaseToken || Date.parse(task.claim.expiresAt) <= now) {
      throw new WorkspaceError("CONFLICT", "Task lease is expired or superseded", 409, { code: "STALE_LEASE" });
    }
    task.claim.heartbeatAt = new Date(now).toISOString();
    task.claim.expiresAt = new Date(now + Math.max(1000, extendMs)).toISOString();
    task.updatedAt = task.claim.heartbeatAt;
    await this.persist();
    return task;
  }

  async releaseTask(taskId: string, principal: Principal = OWNER_PRINCIPAL): Promise<Task> {
    await this.init();
    const task = await this.getTask(taskId, principal);
    const at = nowIso();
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
    > & { leaseToken?: string; expectedVersion?: number; requireEvidenceForDone?: boolean },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Task> {
    await this.init();
    const task = await this.getTask(taskId, principal);
    const now = Date.now();

    // Prevent expired workers from silently overwriting newer task state.
    if (patch.leaseToken !== undefined) {
      if (!task.claim || task.claim.leaseToken !== patch.leaseToken || Date.parse(task.claim.expiresAt) <= now) {
        this.recordAudit(principal, "task.update", "task", task.id, task.projectId, "conflict", `Rejected stale lease update on ${task.key}`);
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

    // Evidence-based completion gate when requested (default true for verified/done with criteria).
    const nextStatus = patch.status ?? task.status;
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
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, eventType, principal.id);
    this.recordAudit(principal, eventType, "task", task.id, task.projectId, "ok", `${task.key}: ${changes.join(", ")}`);
    await this.persist();
    return task;
  }

  async addTaskComment(taskId: string, body: string, principal: Principal = OWNER_PRINCIPAL): Promise<Task> {
    await this.init();
    const task = await this.getTask(taskId, principal);
    const trimmed = body.trim();
    if (!trimmed) throw new WorkspaceError("VALIDATION", "Comment body is required", 400);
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
    await this.init();
    const task = await this.getTask(taskId, principal);
    const at = nowIso();
    const ev: VerificationEvidence = {
      id: makeId("evd"),
      summary: input.summary.trim(),
      commands: (input.commands ?? []).map((c) => redactSecrets(c)),
      passed: input.passed,
      recordedBy: principal.name,
      recordedAt: at,
      artifactIds: input.artifactIds ?? [],
    };
    task.evidence.push(ev);
    if (ev.passed && (task.status === "in_progress" || task.status === "review")) {
      task.status = "verified";
    }
    task.version += 1;
    task.updatedAt = at;
    task.history.push({ at, actorId: principal.id, actorName: principal.name, action: "evidence", detail: `${ev.passed ? "PASS" : "FAIL"}: ${ev.summary}` });
    this.recordSyncAndEvent("task", task.id, task.projectId, "upsert", task.version, task, "task.verified", principal.id);
    this.recordAudit(principal, "task.evidence", "task", task.id, task.projectId, "ok", `${task.key} evidence: ${ev.passed ? "PASS" : "FAIL"}`);
    await this.persist();
    return task;
  }

  // -------------------------------------------------------------------------
  // Knowledge Documents (Markdown + immutable versions + supersession)
  // -------------------------------------------------------------------------
  async listDocs(filter: { projectId?: string | null; scope?: EntityScope; search?: string } = {}, principal: Principal = OWNER_PRINCIPAL): Promise<KnowledgeDoc[]> {
    await this.init();
    const q = filter.search?.trim().toLowerCase() ?? "";
    return this.data.docs
      .filter((d) => !d.projectId || principal.allowedProjectIds === null || principal.allowedProjectIds.includes(d.projectId))
      .filter((d) => filter.projectId === undefined || d.projectId === filter.projectId)
      .filter((d) => !filter.scope || d.scope === filter.scope)
      .filter((d) => !q || `${d.title} ${d.content} ${d.tags.join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async createDoc(
    input: {
      title: string;
      content: string;
      projectId?: string | null;
      scope?: EntityScope;
      tags?: string[];
      source?: string;
      confidence?: number;
      verification?: VerificationStatus;
      supersedesId?: string | null;
    },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<KnowledgeDoc> {
    await this.init();
    const projectId = input.projectId ?? null;
    if (projectId) await this.getProject(projectId, principal);
    const title = input.title.trim();
    if (!title) throw new WorkspaceError("VALIDATION", "Document title is required", 400);
    const at = nowIso();
    const checksum = sha256Hex(input.content);
    const doc: KnowledgeDoc = {
      id: makeId("doc"),
      projectId,
      scope: input.scope ?? (projectId ? "project" : "global"),
      title,
      slug: slugify(title),
      content: input.content,
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      backlinks: [],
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
    if (input.supersedesId) {
      const old = this.data.docs.find((d) => d.id === input.supersedesId);
      if (old) {
        old.supersededById = doc.id;
        old.verification = "superseded";
        old.updatedAt = at;
      }
    }
    this.data.docs.push(doc);
    this.recordSyncAndEvent("doc", doc.id, doc.projectId, "upsert", 1, doc, "knowledge.updated", principal.id);
    this.recordAudit(principal, "doc.create", "doc", doc.id, doc.projectId, "ok", `Created document ${doc.title}`);
    await this.persist();
    return doc;
  }

  async updateDoc(
    id: string,
    patch: { title?: string; content?: string; tags?: string[]; verification?: VerificationStatus; summary?: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<KnowledgeDoc> {
    await this.init();
    const doc = this.data.docs.find((d) => d.id === id);
    if (!doc) throw new WorkspaceError("NOT_FOUND", `Document not found: ${id}`, 404);
    if (doc.projectId) assertProjectAccess(principal, doc.projectId);
    const at = nowIso();
    if (patch.title !== undefined && patch.title.trim()) doc.title = patch.title.trim();
    if (patch.tags !== undefined) doc.tags = patch.tags;
    if (patch.verification !== undefined) doc.verification = patch.verification;
    if (patch.content !== undefined && patch.content !== doc.content) {
      doc.content = patch.content;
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
    this.recordSyncAndEvent("doc", doc.id, doc.projectId, "upsert", doc.currentVersion, doc, "knowledge.updated", principal.id);
    await this.persist();
    return doc;
  }

  // -------------------------------------------------------------------------
  // Permanent Intelligence (memories, rules, skills, software, domain, lessons, mistakes, solutions, decisions)
  // -------------------------------------------------------------------------
  async listIntelligence(
    filter: { kind?: IntelligenceKind; projectId?: string | null; scope?: EntityScope; search?: string; includeSuperseded?: boolean } = {},
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<IntelligenceItem[]> {
    await this.init();
    const q = filter.search?.trim().toLowerCase() ?? "";
    return this.data.intelligence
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
    await this.init();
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
      precedence: input.kind === "rule" ? input.precedence ?? "contextual" : input.precedence ?? null,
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
    this.recordSyncAndEvent("intelligence", item.id, item.projectId, "upsert", 1, item, "knowledge.updated", principal.id);
    this.recordAudit(principal, "intelligence.create", item.kind, item.id, item.projectId, "ok", `Created ${item.kind}: ${item.title}`);
    await this.persist();
    return item;
  }

  async supersedeIntelligence(
    priorId: string,
    replacement: { title?: string; content: string; summary?: string; verification?: VerificationStatus; preventionFix?: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ prior: IntelligenceItem; current: IntelligenceItem }> {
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
  // Structured Databases (single record set, multiple views)
  // -------------------------------------------------------------------------
  async listDatabases(projectId?: string | null, principal: Principal = OWNER_PRINCIPAL): Promise<StructuredDatabase[]> {
    await this.init();
    return this.data.databases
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
    await this.init();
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
    this.data.databases.push(db);
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", 1, db, "database.created", principal.id);
    await this.persist();
    return db;
  }

  async addDatabaseRecord(
    dbId: string,
    values: DatabaseRecord["values"],
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<DatabaseRecord> {
    await this.init();
    const db = this.data.databases.find((d) => d.id === dbId);
    if (!db) throw new WorkspaceError("NOT_FOUND", `Database not found: ${dbId}`, 404);
    if (db.projectId) assertProjectAccess(principal, db.projectId);
    const at = nowIso();
    const rec: DatabaseRecord = { id: makeId("rec"), values, createdAt: at, updatedAt: at };
    db.records.push(rec);
    db.version += 1;
    db.updatedAt = at;
    this.recordSyncAndEvent("database", db.id, db.projectId, "upsert", db.version, { dbId, rec }, "database.updated", principal.id);
    await this.persist();
    return rec;
  }

  async updateDatabaseRecord(
    dbId: string,
    recordId: string,
    values: DatabaseRecord["values"],
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<DatabaseRecord> {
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
    await this.persist();
    return rec;
  }

  // -------------------------------------------------------------------------
  // Channels & Messages (dedup + threads + promote to entity)
  // -------------------------------------------------------------------------
  async listChannels(principal: Principal = OWNER_PRINCIPAL): Promise<Channel[]> {
    await this.init();
    return this.data.channels.filter(
      (c) => !c.projectId || principal.allowedProjectIds === null || principal.allowedProjectIds.includes(c.projectId),
    );
  }

  async createChannel(
    input: { name: string; description?: string; kind?: Channel["kind"]; projectId?: string | null },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<Channel> {
    await this.init();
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
    this.data.channels.push(ch);
    await this.persist();
    return ch;
  }

  async listMessages(channelId: string, principal: Principal = OWNER_PRINCIPAL): Promise<ChannelMessage[]> {
    await this.init();
    const ch = this.data.channels.find((c) => c.id === channelId || c.slug === channelId);
    if (!ch) throw new WorkspaceError("NOT_FOUND", `Channel not found: ${channelId}`, 404);
    if (ch.projectId) assertProjectAccess(principal, ch.projectId);
    return this.data.messages
      .filter((m) => m.channelId === ch.id && !m.deletedAt)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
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
    await this.init();
    const ch = this.data.channels.find((c) => c.id === input.channelId || c.slug === input.channelId);
    if (!ch) throw new WorkspaceError("NOT_FOUND", `Channel not found: ${input.channelId}`, 404);
    if (ch.projectId) assertProjectAccess(principal, ch.projectId);
    if (input.clientEventId) {
      const existing = this.data.messages.find(
        (m) => m.channelId === ch.id && m.clientEventId === input.clientEventId,
      );
      if (existing) return { message: existing, deduplicated: true };
    }
    const body = redactSecrets(input.body.trim());
    if (!body) throw new WorkspaceError("VALIDATION", "Message body is required", 400);
    const mentions = Array.from(body.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) => m[1]!);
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

  async toggleMessageFlag(messageId: string, field: "pinned" | "saved", principal: Principal = OWNER_PRINCIPAL): Promise<ChannelMessage> {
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
    await this.init();
    const msg = this.data.messages.find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) throw new WorkspaceError("NOT_FOUND", `Message not found: ${messageId}`, 404);
    const projectId = options.projectId ?? msg.linkedProjectId ?? this.data.projects.find((p) => !p.deletedAt)?.id ?? null;
    const title = (options.title ?? msg.body.split("\n")[0] ?? "From channel").slice(0, 90);
    let createdId: string;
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
      msg.linkedTaskId = task.id;
    } else if (target === "knowledge") {
      const doc = await this.createDoc(
        { title, content: msg.body, projectId, source: `channel:${msg.channelId}#${msg.id}` },
        principal,
      );
      createdId = doc.id;
      msg.linkedKnowledgeId = doc.id;
    } else {
      const item = await this.createIntelligence(
        { kind: target, title, content: msg.body, projectId, scope: projectId ? "project" : "global", provenance: `channel:${msg.channelId}#${msg.id}` },
        principal,
      );
      createdId = item.id;
    }
    msg.promotedTo = { entityType: target, entityId: createdId, at: nowIso() };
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
    await this.init();
    await this.getProject(input.projectId, principal);
    const tasks = this.data.tasks.filter((t) => t.projectId === input.projectId);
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
    await this.init();
    await this.getProject(input.projectId, principal);
    const existingCount = this.data.handoffs.filter((h) => h.projectId === input.projectId).length;
    const handoff: Handoff = {
      id: makeId("hof"),
      version: existingCount + 1,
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
    this.data.handoffs.unshift(handoff);
    this.recordSyncAndEvent("handoff", handoff.id, handoff.projectId, "upsert", handoff.version, handoff, "handoff.created", principal.id);
    this.recordAudit(principal, "handoff.create", "handoff", handoff.id, handoff.projectId, "ok", `Handoff v${handoff.version} from ${handoff.sourceAssistant}`);
    await this.persist();
    return handoff;
  }

  async listHandoffs(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<Handoff[]> {
    await this.init();
    return this.data.handoffs
      .filter((h) => !projectId || h.projectId === projectId)
      .filter((h) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(h.projectId));
  }

  async listCheckpoints(projectId?: string, principal: Principal = OWNER_PRINCIPAL): Promise<Checkpoint[]> {
    await this.init();
    return this.data.checkpoints
      .filter((c) => !projectId || c.projectId === projectId)
      .filter((c) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(c.projectId));
  }

  async buildProjectContext(projectId: string, principal: Principal = OWNER_PRINCIPAL): Promise<ProjectContextBundle> {
    await this.init();
    const project = await this.getProject(projectId, principal);
    const milestones = this.data.milestones.filter((m) => m.projectId === project.id);
    const activeMilestone = milestones.find((m) => m.status === "active") ?? milestones.find((m) => m.status === "planned") ?? null;
    const tasks = this.data.tasks.filter((t) => t.projectId === project.id);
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
    const latestCheckpoint = this.data.checkpoints.find((c) => c.projectId === project.id) ?? null;
    const latestHandoff = this.data.handoffs.find((h) => h.projectId === project.id) ?? null;
    const scopedIntel = this.data.intelligence.filter(
      (i) => i.verification !== "superseded" && (i.projectId === project.id || i.scope === "global"),
    );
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
    const artifacts = this.data.artifacts
      .filter((a) => a.projectId === project.id)
      .slice(0, 20)
      .map((a) => ({ id: a.id, name: a.name, location: a.location, pathOrUrl: a.pathOrUrl, checksum: a.checksum }));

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
      artifacts,
      nextRecommendedAction,
      generatedAt: nowIso(),
    };
    return { ...bundleBase, tokenEstimate: estimateTokens(bundleBase) };
  }

  // -------------------------------------------------------------------------
  // Assistants, Approvals, Automations, Artifacts, Audit, Sync
  // -------------------------------------------------------------------------
  async listAssistants(): Promise<AssistantRecord[]> {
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
    await this.init();
    const at = nowIso();
    const id = input.id ?? `ast_${slugify(input.name)}`;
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
    await this.init();
    return this.data.approvals;
  }

  async createApproval(
    input: { projectId?: string | null; title: string; rationale: string; action: string; riskLevel?: ApprovalRequest["riskLevel"] },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<ApprovalRequest> {
    await this.init();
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
    await this.init();
    return this.data.automations;
  }

  async createAutomation(
    input: { name: string; eventType: string; actionType: AutomationRule["actionType"]; target: string },
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<AutomationRule> {
    await this.init();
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
    this.data.automations.push(rule);
    this.recordAudit(principal, "automation.create", "automation", rule.id, null, "ok", `Created automation ${rule.name}`);
    await this.persist();
    return rule;
  }

  async toggleAutomation(id: string, enabled: boolean, principal: Principal = OWNER_PRINCIPAL): Promise<AutomationRule> {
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
    await this.init();
    return this.data.artifacts
      .filter((a) => !projectId || a.projectId === projectId)
      .filter((a) => principal.allowedProjectIds === null || principal.allowedProjectIds.includes(a.projectId));
  }

  async registerArtifact(
    input: {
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
    await this.init();
    await this.getProject(input.projectId, principal);
    const safePath = sanitizePathOrUrl(input.pathOrUrl);
    const art: ArtifactRecord = {
      id: makeId("art"),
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
    this.data.artifacts.unshift(art);
    this.recordSyncAndEvent("artifact", art.id, art.projectId, "upsert", 1, art, "artifact.registered", principal.id);
    await this.persist();
    return art;
  }

  async listAudit(limit = 100): Promise<AuditEntry[]> {
    await this.init();
    return this.data.auditLog.slice(0, Math.min(500, Math.max(1, limit)));
  }

  async listEvents(limit = 50): Promise<WorkspaceEvent[]> {
    await this.init();
    return this.data.events.slice(0, Math.min(200, Math.max(1, limit)));
  }

  // -------------------------------------------------------------------------
  // Sync (incremental change feed + conflict detection & resolution)
  // -------------------------------------------------------------------------
  async getSyncState(sinceSeq = 0) {
    await this.init();
    return {
      schemaVersion: this.data.schemaVersion,
      currentSeq: this.data.syncSeq,
      changes: this.data.syncChanges.filter((c) => c.seq > sinceSeq),
      conflicts: this.data.syncConflicts,
      updatedAt: this.data.updatedAt,
    };
  }

  async pushSyncChanges(
    deviceId: string,
    changes: { entityType: string; entityId: string; baseVersion: number; payload: Record<string, unknown> }[],
    principal: Principal = OWNER_PRINCIPAL,
  ): Promise<{ accepted: number; conflicts: SyncConflict[]; currentSeq: number }> {
    await this.init();
    const conflicts: SyncConflict[] = [];
    let accepted = 0;
    for (const c of changes) {
      if (c.entityType === "project") {
        const existing = this.data.projects.find((p) => p.id === c.entityId);
        if (existing && existing.version !== c.baseVersion) {
          const conflict: SyncConflict = {
            id: makeId("cnf"),
            entityType: c.entityType,
            entityId: c.entityId,
            localVersion: c.baseVersion,
            remoteVersion: existing.version,
            deviceId,
            reason: `Offline edit based on v${c.baseVersion} conflicts with server v${existing.version}`,
            resolved: false,
            resolution: null,
            createdAt: nowIso(),
          };
          this.data.syncConflicts.unshift(conflict);
          conflicts.push(conflict);
          continue;
        }
        if (existing) {
          await this.updateProject(existing.id, c.payload, principal);
          accepted += 1;
        }
      } else if (c.entityType === "task") {
        const existing = this.data.tasks.find((t) => t.id === c.entityId);
        if (existing && existing.version !== c.baseVersion) {
          const conflict: SyncConflict = {
            id: makeId("cnf"),
            entityType: c.entityType,
            entityId: c.entityId,
            localVersion: c.baseVersion,
            remoteVersion: existing.version,
            deviceId,
            reason: `Offline task edit based on v${c.baseVersion} conflicts with server v${existing.version}`,
            resolved: false,
            resolution: null,
            createdAt: nowIso(),
          };
          this.data.syncConflicts.unshift(conflict);
          conflicts.push(conflict);
          continue;
        }
        if (existing) {
          await this.updateTask(existing.id, c.payload, principal);
          accepted += 1;
        }
      }
    }
    await this.persist();
    return { accepted, conflicts, currentSeq: this.data.syncSeq };
  }

  async resolveConflict(id: string, resolution: "keep_server" | "accept_client" | "merged"): Promise<SyncConflict> {
    await this.init();
    const conflict = this.data.syncConflicts.find((c) => c.id === id);
    if (!conflict) throw new WorkspaceError("NOT_FOUND", `Conflict not found: ${id}`, 404);
    conflict.resolved = true;
    conflict.resolution = resolution;
    await this.persist();
    return conflict;
  }

  // -------------------------------------------------------------------------
  // Global Search (fast indexed substring/token scoring)
  // -------------------------------------------------------------------------
  async search(query: string, opts: { projectId?: string; types?: string[]; limit?: number } = {}, principal: Principal = OWNER_PRINCIPAL): Promise<GlobalSearchResult[]> {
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
    await this.init();
    const copy = structuredClone(this.data);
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
    const target = new WorkspaceStore({ filePath: isolatedFilePath, mode: "file", label: "Isolated restore" });
    target.data = structuredClone(envelope.data);
    target.initialized = true;
    await target.persist();
    return target;
  }

  /** Builds a real graph projection for the Universe view. */
  async getGraph(principal: Principal = OWNER_PRINCIPAL) {
    await this.init();
    const nodes: { id: string; label: string; kind: string; projectId: string | null }[] = [];
    const edges: { from: string; to: string; label: string }[] = [];
    const projects = await this.listProjects(principal, false);
    for (const p of projects) nodes.push({ id: p.id, label: p.name, kind: "project", projectId: p.id });
    for (const t of await this.listTasks({}, principal)) {
      nodes.push({ id: t.id, label: `${t.key} ${t.title.slice(0, 26)}`, kind: "task", projectId: t.projectId });
      edges.push({ from: t.projectId, to: t.id, label: "task" });
      for (const dep of t.dependencyIds) edges.push({ from: dep, to: t.id, label: "blocks" });
      for (const kid of t.relatedKnowledgeIds) edges.push({ from: kid, to: t.id, label: "informs" });
    }
    for (const d of await this.listDocs({}, principal)) {
      nodes.push({ id: d.id, label: d.title.slice(0, 28), kind: "doc", projectId: d.projectId });
      if (d.projectId) edges.push({ from: d.projectId, to: d.id, label: "doc" });
    }
    for (const i of await this.listIntelligence({}, principal)) {
      nodes.push({ id: i.id, label: i.title.slice(0, 28), kind: i.kind, projectId: i.projectId });
      if (i.projectId) edges.push({ from: i.projectId, to: i.id, label: i.kind });
    }
    for (const h of await this.listHandoffs(undefined, principal)) {
      nodes.push({ id: h.id, label: `Handoff v${h.version}`, kind: "handoff", projectId: h.projectId });
      edges.push({ from: h.projectId, to: h.id, label: "handoff" });
    }
    return { nodes, edges };
  }

  /** Summary stats derived exclusively from real stored records. */
  async getAnalytics(principal: Principal = OWNER_PRINCIPAL) {
    await this.init();
    const projects = await this.listProjects(principal, true);
    const tasks = await this.listTasks({}, principal);
    const handoffs = await this.listHandoffs(undefined, principal);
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
        registeredAssistants: this.data.assistants.length,
        connectedAssistants: this.data.assistants.filter((a) => ["connected", "available", "assigned", "running", "waiting"].includes(a.status)).length,
        runningAssistants: this.data.assistants.filter((a) => a.status === "running").length,
        handoffs: handoffs.length,
        checkpoints: this.data.checkpoints.length,
      },
      knowledge: {
        docs: this.data.docs.length,
        intelligence: this.data.intelligence.filter((i) => i.verification !== "superseded").length,
        superseded: this.data.intelligence.filter((i) => i.verification === "superseded").length,
        databases: this.data.databases.length,
        records: this.data.databases.reduce((sum, d) => sum + d.records.length, 0),
      },
      channels: {
        total: this.data.channels.length,
        messages: this.data.messages.filter((m) => !m.deletedAt).length,
      },
      approvalsPending: this.data.approvals.filter((a) => a.status === "pending").length,
      social: {
        connected: false,
        reason: "No YouTube or social analytics source is connected in this deployment.",
      },
      generatedAt: nowIso(),
    };
  }
}

export { join };
