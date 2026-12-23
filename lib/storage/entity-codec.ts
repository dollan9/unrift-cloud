import {nativeSchema,projectNative} from "./native-recovery";
import {WorkspaceError} from "@/lib/workspace/types";
import { markedPrivate } from "@/lib/knowledge-archive/contract";
import { redactSecrets, sha256Hex, slugify } from "@/lib/workspace/security";
import type {
  ArtifactRecord,
  Channel,
  ChannelMessage,
  Checkpoint,
  Handoff,
  IntelligenceItem,
  IntelligenceKind,
  KnowledgeDoc,
  Milestone,
  Project,
  StructuredDatabase,
  Task,
  TaskStatus,
  VerificationStatus,
} from "@/lib/workspace/types";

export const INTELLIGENCE_ENTITY_TYPES: readonly IntelligenceKind[] = [
  "memory",
  "rule",
  "skill",
  "software",
  "domain",
  "lesson",
  "mistake",
  "solution",
  "preference",
  "blueprint",
  "decision",
] as const;

const INTELLIGENCE_SET = new Set<string>(INTELLIGENCE_ENTITY_TYPES);

/**
 * Normalizes Desktop/Cloud/Legacy entity type aliases into one canonical `workspace_entities.entity_type`.
 */
export function canonicalEntityType(raw: string, payload?: Record<string, unknown>): string {
  const t = String(raw ?? "").trim().toLowerCase();
  if (t === "doc" || t === "vault_note" || t === "note") return "document";
  if (t === "failure" || t === "error_pattern") return "mistake";
  if (t === "software_intel" || t === "software_intelligence") return "software";
  if (t === "domain_intel" || t === "domain_intelligence") return "domain";
  if (t === "intelligence" && payload && typeof payload.kind === "string") {
    return canonicalEntityType(payload.kind);
  }
  if (t === "knowledge") return "document";
  return t;
}

export function isIntelligenceEntityType(canonicalType: string): canonicalType is IntelligenceKind {
  return INTELLIGENCE_SET.has(canonicalType);
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNullableString(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
  if (typeof v === "string" && v.trim()) {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x)).filter(Boolean);
    } catch {
      return v.split(",").map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

function asIso(v: unknown, fallback: string): string {
  if (typeof v === "string" && v.trim()) {
    const ts = Date.parse(v);
    if (Number.isFinite(ts)) return new Date(ts).toISOString();
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    // Support unix seconds or milliseconds from Rust SQLite
    const ms = v < 10_000_000_000 ? v * 1000 : v;
    return new Date(ms).toISOString();
  }
  return fallback;
}

function normalizeTaskStatus(raw: unknown): TaskStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  const map: Record<string, TaskStatus> = {
    backlog: "backlog",
    todo: "ready",
    open: "ready",
    ready: "ready",
    pending: "ready",
    in_progress: "in_progress",
    active: "in_progress",
    working: "in_progress",
    review: "review",
    verified: "verified",
    done: "done",
    completed: "done",
    closed: "done",
    blocked: "blocked",
    cancelled: "cancelled",
    canceled: "cancelled",
  };
  return map[s] ?? "ready";
}

function normalizeVerification(raw: unknown): VerificationStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "verified" || s === "disputed" || s === "superseded" || s === "unverified") return s;
  if (s === "active" || s === "confirmed" || s === "true") return "verified";
  return "unverified";
}

/** Extracts [[Document Title]] and [[doc_id]] wikilink targets from Markdown. */
export function extractBacklinkTargets(content: string): string[] {
  const out = new Set<string>();
  for (const m of content.matchAll(/\[\[([^\[\]|#]+)(?:[#|][^\[\]]*)?\]\]/g)) {
    const target = (m[1] ?? "").trim();
    if (target) out.add(target);
  }
  return Array.from(out);
}

/**
 * Losslessly normalizes an incoming Desktop Rust Core (snake_case) or Cloud (camelCase) entity payload
 * into the canonical Cloud entity shape while preserving stable IDs, provenance, and extra metadata.
 */
export function normalizeIncomingEntity(
  rawType: string,
  entityId: string,
  raw: Record<string, unknown>,
  nowIso: string,
): {
  canonicalType: string;
  projectId: string | null;
  payload: Record<string, unknown>;
  searchText: string;
} {
  const canonicalType = canonicalEntityType(rawType, raw);
  const projectId =
    asNullableString(raw.projectId) ??
    asNullableString(raw.project_id) ??
    (canonicalType === "project" ? entityId : null);
  const createdAt = asIso(raw.createdAt ?? raw.created_at, nowIso);
  const updatedAt = asIso(raw.updatedAt ?? raw.updated_at, createdAt);
  const version = typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : 1;

  const excludeFromArchive=markedPrivate(raw);
  let payload: Record<string, unknown>;

  if(nativeSchema(canonicalType)){
    const native=projectNative(canonicalType,{...raw,projectId});
    if(!native||native.id!==entityId||(native.project_id??null)!==projectId)
      throw new WorkspaceError("VALIDATION","Native record is invalid or contains unsupported private data.",400);
    return {canonicalType,projectId,payload:native,searchText:extractSearchText(canonicalType,native)};
  }
  if (canonicalType === "project") {
    const name = asString(raw.name || raw.title, entityId).trim() || entityId;
    const rawStatus = asString(raw.status, "active").toLowerCase();
    const status = (["active", "paused", "completed", "archived"].includes(rawStatus) ? rawStatus : "active") as Project["status"];
    const p: Project = {
      id: entityId,
      slug: asString(raw.slug) || slugify(name),
      name,
      description: asString(raw.description),
      objective: asString(raw.objective || raw.vision || raw.description),
      requirements: asStringArray(raw.requirements),
      specifications: asString(raw.specifications),
      status,
      priority: (["urgent", "high", "medium", "low", "none"].includes(asString(raw.priority)) ? raw.priority : "medium") as Project["priority"],
      owner: asString(raw.owner, "Owner"),
      assignedAssistantIds: asStringArray(raw.assignedAssistantIds ?? raw.assigned_assistant_ids),
      tags: asStringArray(raw.tags ?? raw.tags_json),
      rules: asStringArray(raw.rules),
      preferences: asStringArray(raw.preferences),
      repoRefs: Array.isArray(raw.repoRefs)
        ? (raw.repoRefs as Project["repoRefs"])
        : asNullableString(raw.root_path ?? raw.rootPath)
          ? [{ url: String(raw.root_path ?? raw.rootPath), provider: "local", localPath: String(raw.root_path ?? raw.rootPath) }]
          : [],
      favorite: Boolean(raw.favorite),
      archived: Boolean(raw.archived) || status === "archived",
      deletedAt: asNullableString(raw.deletedAt ?? raw.deleted_at),
      version,
      createdAt,
      updatedAt,
    };
    payload = p as unknown as Record<string, unknown>;
  } else if (canonicalType === "task") {
    const title = asString(raw.title || raw.name, entityId).trim() || entityId;
    const status = normalizeTaskStatus(raw.status);
    const t: Task = {
      id: entityId,
      key: asString(raw.key) || `TSK-${entityId.slice(-4).toUpperCase()}`,
      projectId: projectId ?? "prj_unassigned",
      parentTaskId: asNullableString(raw.parentTaskId ?? raw.parent_task_id),
      milestoneId: asNullableString(raw.milestoneId ?? raw.milestone_id),
      cycle: asNullableString(raw.cycle),
      title,
      description: asString(raw.description),
      status,
      priority: (["urgent", "high", "medium", "low", "none"].includes(asString(raw.priority)) ? raw.priority : "medium") as Task["priority"],
      labels: asStringArray(raw.labels ?? raw.tags),
      humanOwner: asNullableString(raw.humanOwner ?? raw.human_owner),
      assignedAssistantId: asNullableString(raw.assignedAssistantId ?? raw.assigned_assistant_id ?? raw.assigned_agent),
      acceptanceCriteria: asStringArray(raw.acceptanceCriteria ?? raw.acceptance_criteria),
      dependencyIds: asStringArray(raw.dependencyIds ?? raw.dependency_ids),
      blockerReason: asNullableString(raw.blockerReason ?? raw.blocker_reason),
      dueDate: asNullableString(raw.dueDate ?? raw.due_date),
      estimateHours: typeof raw.estimateHours === "number" ? raw.estimateHours : null,
      claim: (raw.claim as Task["claim"]) ?? null,
      comments: Array.isArray(raw.comments) ? (raw.comments as Task["comments"]) : [],
      evidence: Array.isArray(raw.evidence) ? (raw.evidence as Task["evidence"]) : [],
      relatedKnowledgeIds: asStringArray(raw.relatedKnowledgeIds),
      relatedRuleIds: asStringArray(raw.relatedRuleIds),
      relatedSkillIds: asStringArray(raw.relatedSkillIds),
      relatedDecisionIds: asStringArray(raw.relatedDecisionIds),
      repoBranch: asNullableString(raw.repoBranch ?? raw.repo_branch),
      commitSha: asNullableString(raw.commitSha ?? raw.commit_sha),
      prNumber: typeof raw.prNumber === "number" ? raw.prNumber : null,
      history: Array.isArray(raw.history) ? (raw.history as Task["history"]) : [],
      version,
      createdAt,
      updatedAt,
      completedAt: status === "done" ? asIso(raw.completedAt ?? raw.completed_at, updatedAt) : null,
    };
    payload = t as unknown as Record<string, unknown>;
  } else if (canonicalType === "document") {
    const title = asString(raw.title || raw.name, entityId).trim() || entityId;
    const content = asString(raw.content || raw.body);
    const currentVersion =
      typeof raw.currentVersion === "number"
        ? raw.currentVersion
        : typeof raw.version === "number"
          ? raw.version
          : 1;
    const versions = Array.isArray(raw.versions) && raw.versions.length
      ? (raw.versions as KnowledgeDoc["versions"])
      : [
          {
            version: currentVersion,
            content,
            summary: "Synced revision",
            checksum: sha256Hex(content),
            updatedBy: asString(raw.source || raw.author, "desktop"),
            updatedAt,
          },
        ];
    const d: KnowledgeDoc = {
      id: entityId,
      projectId,
      scope: (asString(raw.scope) === "project" || projectId ? "project" : "global"),
      parentId: asNullableString(raw.parentId ?? raw.parent_id),
      title,
      slug: asString(raw.slug) || slugify(title),
      content,
      tags: asStringArray(raw.tags ?? raw.tags_json),
      backlinks: Array.isArray(raw.backlinks) && raw.backlinks.length ? asStringArray(raw.backlinks) : extractBacklinkTargets(content),
      source: asString(raw.source || raw.path, "desktop"),
      confidence: typeof raw.confidence === "number" ? raw.confidence : 0.85,
      verification: normalizeVerification(raw.verification),
      supersedesId: asNullableString(raw.supersedesId ?? raw.supersedes_id),
      supersededById: asNullableString(raw.supersededById ?? raw.superseded_by_id),
      currentVersion,
      versions,
      createdAt,
      updatedAt,
    };
    payload = d as unknown as Record<string, unknown>;
  } else if (isIntelligenceEntityType(canonicalType)) {
    const content = redactSecrets(
      asString(raw.content || raw.body || raw.body_md || raw.rule_text || raw.guidance || raw.decision || raw.description || raw.rationale || raw.summary || raw.value),
    );
    const title = asString(
      raw.title || raw.name || raw.key || raw.error_type || raw.pattern || content.slice(0, 80),
      entityId,
    ).trim() || entityId;
    const summary = redactSecrets(asString(raw.summary) || content.slice(0, 180));
    const item: IntelligenceItem = {
      id: entityId,
      kind: canonicalType,
      scope: (asString(raw.scope) === "project" || projectId ? "project" : "global"),
      projectId,
      title,
      content,
      summary,
      tags: asStringArray(raw.tags ?? raw.tags_json),
      precedence: canonicalType === "rule"
        ? ((["strict", "contextual", "advisory"].includes(asString(raw.precedence ?? raw.enforcement))
            ? (raw.precedence ?? raw.enforcement)
            : "contextual") as IntelligenceItem["precedence"])
        : null,
      provenance: asString(raw.provenance || raw.source || raw.source_type || raw.author || raw.created_by, "synced"),
      confidence: typeof raw.confidence === "number" ? raw.confidence : 0.85,
      verification: normalizeVerification(raw.verification ?? raw.status),
      supersedesId: asNullableString(raw.supersedesId ?? raw.supersedes_id),
      supersededById: asNullableString(raw.supersededById ?? raw.superseded_by_id),
      errorSignature: asNullableString(raw.errorSignature ?? raw.error_signature ?? raw.error_type),
      rootCause: asNullableString(raw.rootCause ?? raw.root_cause),
      preventionFix: asNullableString(raw.preventionFix ?? raw.prevention_fix ?? raw.prevention_rule ?? raw.guidance ?? raw.resolution ?? raw.verified_fix),
      version,
      createdAt,
      updatedAt,
    };
    payload = item as unknown as Record<string, unknown>;
  } else if (canonicalType === "handoff") {
    // Desktop handoff context is structured JSON. Map only known collaboration fields.
    let context: Record<string,unknown> = {};
    if (typeof raw.context_json === "string") {
      try { const parsed = JSON.parse(raw.context_json); if (parsed && !Array.isArray(parsed) && typeof parsed === "object") context=parsed; } catch { /* optional context */ }
    }
    raw = {...context,...raw};
    const h: Handoff = {
      id: entityId,
      version,
      sourceAssistant: asString(raw.sourceAssistant ?? raw.source_assistant ?? raw.from_agent ?? raw.created_by, "assistant"),
      targetAssistant: asNullableString(raw.targetAssistant ?? raw.target_assistant ?? raw.to_agent),
      projectId: projectId ?? "prj_unassigned",
      taskId: asNullableString(raw.taskId ?? raw.task_id),
      completedActions: asStringArray(raw.completedActions ?? raw.completed_actions),
      currentState: redactSecrets(asString(raw.currentState ?? raw.current_state ?? raw.summary ?? raw.content)),
      modifiedFiles: asStringArray(raw.modifiedFiles ?? raw.modified_files),
      repoRefs: asStringArray(raw.repoRefs ?? raw.repo_refs),
      commitIds: asStringArray(raw.commitIds ?? raw.commit_ids),
      uncommittedRefs: asStringArray(raw.uncommittedRefs ?? raw.uncommitted_refs),
      commandsExecuted: asStringArray(raw.commandsExecuted ?? raw.commands_executed),
      verificationResults: asStringArray(raw.verificationResults ?? raw.verification_results),
      unresolvedIssues: asStringArray(raw.unresolvedIssues ?? raw.unresolved_issues),
      knownRisks: asStringArray(raw.knownRisks ?? raw.known_risks),
      nextSteps: asStringArray(raw.nextSteps ?? raw.next_steps),
      requiredPermissions: asStringArray(raw.requiredPermissions ?? raw.required_permissions),
      knowledgeRefs: asStringArray(raw.knowledgeRefs ?? raw.knowledge_refs),
      checkpointId: asNullableString(raw.checkpointId ?? raw.checkpoint_id),
      createdAt,
    };
    payload = h as unknown as Record<string, unknown>;
  } else if (canonicalType === "checkpoint") {
    const cp: Checkpoint = {
      id: entityId,
      projectId: projectId ?? "prj_unassigned",
      label: asString(raw.label ?? raw.title, "Checkpoint"),
      summary: redactSecrets(asString(raw.summary ?? raw.content)),
      status: asString(raw.status, "saved"),
      completedTaskIds: asStringArray(raw.completedTaskIds ?? raw.completed_task_ids),
      remainingTaskIds: asStringArray(raw.remainingTaskIds ?? raw.remaining_task_ids),
      commitSha: asNullableString(raw.commitSha ?? raw.commit_sha),
      branch: asNullableString(raw.branch),
      createdBy: asString(raw.createdBy ?? raw.created_by, "assistant"),
      verificationPassed: Boolean(raw.verificationPassed ?? raw.verification_passed),
      createdAt,
    };
    payload = cp as unknown as Record<string, unknown>;
  } else if (canonicalType === "channel") {
    const name = asString(raw.name, entityId);
    const ch: Channel = {
      id: entityId,
      slug: asString(raw.slug) || slugify(name),
      name,
      description: asString(raw.description),
      kind: (["general", "project", "private"].includes(asString(raw.kind)) ? raw.kind : projectId ? "project" : "general") as Channel["kind"],
      projectId,
      unreadCount: typeof raw.unreadCount === "number" ? raw.unreadCount : 0,
      createdAt,
      updatedAt,
    };
    payload = ch as unknown as Record<string, unknown>;
  } else if (canonicalType === "message") {
    const msg: ChannelMessage = {
      id: entityId,
      channelId: asString(raw.channelId ?? raw.channel_id, "chn_general"),
      threadRootId: asNullableString(raw.threadRootId ?? raw.thread_root_id),
      authorId: asString(raw.authorId ?? raw.author_id, "assistant"),
      authorName: asString(raw.authorName ?? raw.author_name, "Assistant"),
      authorType: (["human", "assistant", "automation", "system"].includes(asString(raw.authorType ?? raw.author_type))
        ? (raw.authorType ?? raw.author_type)
        : "assistant") as ChannelMessage["authorType"],
      kind: asString(raw.kind, "message") as ChannelMessage["kind"],
      body: redactSecrets(asString(raw.body ?? raw.content)),
      mentions: asStringArray(raw.mentions),
      pinned: Boolean(raw.pinned),
      saved: Boolean(raw.saved),
      clientEventId: asNullableString(raw.clientEventId ?? raw.client_event_id),
      linkedProjectId: asNullableString(raw.linkedProjectId ?? raw.linked_project_id) ?? projectId,
      linkedTaskId: asNullableString(raw.linkedTaskId ?? raw.linked_task_id),
      linkedKnowledgeId: asNullableString(raw.linkedKnowledgeId ?? raw.linked_knowledge_id),
      promotedTo: (raw.promotedTo as ChannelMessage["promotedTo"]) ?? null,
      editedAt: asNullableString(raw.editedAt ?? raw.edited_at),
      deletedAt: asNullableString(raw.deletedAt ?? raw.deleted_at),
      createdAt,
    };
    payload = msg as unknown as Record<string, unknown>;
  } else if (canonicalType === "database") {
    const db: StructuredDatabase = {
      id: entityId,
      projectId,
      name: asString(raw.name, entityId),
      description: asString(raw.description),
      properties: Array.isArray(raw.properties) ? (raw.properties as StructuredDatabase["properties"]) : [],
      views: Array.isArray(raw.views) ? (raw.views as StructuredDatabase["views"]) : [],
      records: Array.isArray(raw.records) ? (raw.records as StructuredDatabase["records"]) : [],
      version,
      createdAt,
      updatedAt,
    };
    payload = db as unknown as Record<string, unknown>;
  } else if (canonicalType === "artifact") {
    const art: ArtifactRecord = {
      id: entityId,
      projectId: projectId ?? "prj_unassigned",
      name: asString(raw.name || raw.filename, entityId),
      kind: (["document", "upload", "artifact", "report", "screenshot", "build", "repo_file"].includes(asString(raw.kind))
        ? raw.kind
        : "artifact") as ArtifactRecord["kind"],
      location: (["cloud", "local", "git", "external"].includes(asString(raw.location))
        ? raw.location
        : "local") as ArtifactRecord["location"],
      pathOrUrl: asString(raw.pathOrUrl ?? raw.path_or_url ?? raw.path ?? raw.uri),
      checksum: asNullableString(raw.checksum ?? raw.sha256),
      sizeBytes: typeof raw.sizeBytes === "number" ? raw.sizeBytes : typeof raw.size_bytes === "number" ? raw.size_bytes : null,
      mimeType: asNullableString(raw.mimeType ?? raw.mime_type),
      branch: asNullableString(raw.branch),
      commitSha: asNullableString(raw.commitSha ?? raw.commit_sha),
      prNumber: typeof raw.prNumber === "number" ? raw.prNumber : null,
      version,
      recordedBy: asString(raw.recordedBy ?? raw.recorded_by, "synced"),
      createdAt,
    };
    payload = art as unknown as Record<string, unknown>;
  } else if (canonicalType === "graph_node" || canonicalType === "graph_edge") {
    const keys = canonicalType === "graph_node" ? ["entityType","entityRefId","label","summary","createdAt"] : ["sourceId","targetId","relationType","weight"];
    payload = {id:entityId,projectId,updatedAt};
    for (const key of keys) {
      const value=raw[key];
      if (typeof value === "string") payload[key]=redactSecrets(value);
      else if (key === "weight" && typeof value === "number") payload[key]=value;
    }
  } else if (canonicalType === "milestone") {
    const m: Milestone = {
      id: entityId,
      projectId: projectId ?? "prj_unassigned",
      title: asString(raw.title || raw.name, entityId),
      description: asString(raw.description),
      dueDate: asNullableString(raw.dueDate ?? raw.due_date),
      status: (["planned", "active", "completed", "missed"].includes(asString(raw.status)) ? raw.status : "planned") as Milestone["status"],
      order: typeof raw.order === "number" ? raw.order : 0,
      createdAt,
      updatedAt,
    };
    payload = m as unknown as Record<string, unknown>;
  } else {
    payload = { ...raw, id: entityId, updatedAt };
  }

  if(excludeFromArchive)payload.localOnly=true; // Preserve privacy intent through canonical normalization.
  return {
    canonicalType,
    projectId,
    payload,
    searchText: extractSearchText(canonicalType, payload),
  };
}

export function extractSearchText(entityType: string, payload: Record<string, unknown>): string {
  const parts: string[] = [entityType];
  const keys = [
    "id",
    "key",
    "slug",
    "title",
    "name",
    "label",
    "summary",
    "description",
    "objective",
    "specifications",
    "content",
    "body",
    "currentState",
    "body_md",
    "vision_summary",
    "architecture_summary",
    "goal",
    "task_title",
    "task_objective",
    "purpose",
    "decision_rationale",
    "preventionFix",
    "rootCause",
    "pathOrUrl",
    "sourceAssistant",
    "authorName",
  ];
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) parts.push(v);
  }
  const arrKeys = ["tags", "labels", "requirements", "nextSteps", "completedActions"];
  for (const k of arrKeys) {
    const v = payload[k];
    if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === "string" && item.trim()) parts.push(item);
      }
    }
  }
  return redactSecrets(parts.join(" ")).slice(0, 16_000);
}
