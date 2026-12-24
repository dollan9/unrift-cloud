/** UNRIFT Cloud — canonical workspace, intelligence & continuity types. */

export const WORKSPACE_SCHEMA_VERSION = 1;

export type EntityScope = "project" | "global";
export type Priority = "urgent" | "high" | "medium" | "low" | "none";
export type ProjectState = "active" | "paused" | "completed" | "archived";

export type TaskStatus =
  | "backlog"
  | "ready"
  | "in_progress"
  | "review"
  | "verified"
  | "done"
  | "blocked"
  | "cancelled";

export type AssistantStatus =
  | "registered"
  | "connected"
  | "available"
  | "assigned"
  | "running"
  | "waiting"
  | "blocked"
  | "disconnected"
  | "unknown";

export type IntelligenceKind =
  | "memory"
  | "rule"
  | "skill"
  | "software"
  | "domain"
  | "lesson"
  | "mistake"
  | "solution"
  | "preference"
  | "blueprint"
  | "decision";

export type RulePrecedence = "strict" | "contextual" | "advisory";
export type VerificationStatus = "unverified" | "verified" | "disputed" | "superseded";
export type ArtifactLocation = "cloud" | "local" | "git" | "external";

export type ChannelKind = "general" | "project" | "private";
export type MessageKind =
  | "message"
  | "progress"
  | "research"
  | "completion"
  | "blocker"
  | "error"
  | "review"
  | "approval"
  | "handoff"
  | "knowledge"
  | "system";

export interface Principal {
  id: string;
  name: string;
  role: "owner" | "assistant" | "automation" | "viewer";
  /** null means unrestricted (owner). Empty array means no projects. */
  allowedProjectIds: string[] | null;
  scopes: string[];
}

export interface RepoRef {
  url: string;
  provider: "github" | "gitlab" | "local" | "other";
  defaultBranch?: string;
  activeBranch?: string;
  lastCommitSha?: string;
  localPath?: string;
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  dueDate: string | null;
  status: "planned" | "active" | "completed" | "missed";
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  description: string;
  objective: string;
  requirements: string[];
  specifications: string;
  status: ProjectState;
  priority: Priority;
  owner: string;
  assignedAssistantIds: string[];
  tags: string[];
  rules: string[];
  preferences: string[];
  repoRefs: RepoRef[];
  favorite: boolean;
  archived: boolean;
  deletedAt: string | null;
  version: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface TaskClaim {
  assistantId: string;
  assistantName: string;
  leaseToken: string;
  claimedAt: string;
  heartbeatAt: string;
  expiresAt: string;
}

export interface TaskComment {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface TaskHistoryEntry {
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  detail: string;
}

export interface VerificationEvidence {
  id: string;
  summary: string;
  commands: string[];
  passed: boolean;
  recordedBy: string;
  recordedAt: string;
  artifactIds: string[];
}

export interface Task {
  id: string;
  key: string;
  projectId: string;
  parentTaskId: string | null;
  milestoneId: string | null;
  cycle: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  labels: string[];
  humanOwner: string | null;
  assignedAssistantId: string | null;
  acceptanceCriteria: string[];
  dependencyIds: string[];
  blockerReason: string | null;
  dueDate: string | null;
  estimateHours: number | null;
  claim: TaskClaim | null;
  comments: TaskComment[];
  evidence: VerificationEvidence[];
  relatedKnowledgeIds: string[];
  relatedRuleIds: string[];
  relatedSkillIds: string[];
  relatedDecisionIds: string[];
  repoBranch: string | null;
  commitSha: string | null;
  prNumber: number | null;
  history: TaskHistoryEntry[];
  version: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface DocVersion {
  version: number;
  content: string;
  summary: string;
  checksum: string;
  updatedBy: string;
  updatedAt: string;
}

export interface KnowledgeDoc {
  id: string;
  projectId: string | null;
  parentId?: string | null;
  scope: EntityScope;
  title: string;
  slug: string;
  content: string;
  tags: string[];
  backlinks: string[];
  source: string;
  confidence: number;
  verification: VerificationStatus;
  supersedesId: string | null;
  supersededById: string | null;
  currentVersion: number;
  versions: DocVersion[];
  createdAt: string;
  updatedAt: string;
}

export interface IntelligenceItem {
  id: string;
  kind: IntelligenceKind;
  scope: EntityScope;
  projectId: string | null;
  title: string;
  content: string;
  summary: string;
  tags: string[];
  precedence: RulePrecedence | null;
  provenance: string;
  confidence: number;
  verification: VerificationStatus;
  supersedesId: string | null;
  supersededById: string | null;
  errorSignature?: string | null;
  rootCause?: string | null;
  preventionFix?: string | null;
  version: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type DbPropertyType =
  | "text"
  | "number"
  | "select"
  | "multi_select"
  | "status"
  | "date"
  | "checkbox"
  | "url"
  | "relation"
  | "rollup"
  | "formula";

export type DbViewType = "table" | "list" | "board" | "calendar" | "gallery" | "timeline";

export interface DbPropertyDef {
  id: string;
  name: string;
  type: DbPropertyType;
  options?: string[];
  relationDbId?: string;
  rollupRelationPropertyId?: string;
  rollupTargetPropertyId?: string;
  rollupAggregation?: "count" | "sum" | "avg" | "list";
  formulaExpression?: string;
}

export interface DbViewDef {
  id: string;
  name: string;
  type: DbViewType;
  groupByPropertyId?: string | null;
  sortByPropertyId?: string | null;
  sortDirection?: "asc" | "desc";
  filterText?: string;
}

export interface DatabaseRecord {
  id: string;
  values: Record<string, string | number | boolean | string[] | null>;
  createdAt: string;
  updatedAt: string;
}

export interface StructuredDatabase {
  id: string;
  projectId: string | null;
  name: string;
  description: string;
  properties: DbPropertyDef[];
  views: DbViewDef[];
  records: DatabaseRecord[];
  version: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface Channel {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: ChannelKind;
  projectId: string | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  threadRootId: string | null;
  authorId: string;
  authorName: string;
  authorType: "human" | "assistant" | "automation" | "system";
  kind: MessageKind;
  body: string;
  mentions: string[];
  pinned: boolean;
  saved: boolean;
  clientEventId: string | null;
  linkedProjectId: string | null;
  linkedTaskId: string | null;
  linkedKnowledgeId: string | null;
  promotedTo: { entityType: string; entityId: string; at: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface Checkpoint {
  id: string;
  projectId: string;
  label: string;
  summary: string;
  status: string;
  completedTaskIds: string[];
  remainingTaskIds: string[];
  commitSha: string | null;
  branch: string | null;
  createdBy: string;
  verificationPassed: boolean;
  createdAt: string;
}

export interface Handoff {
  id: string;
  version: number;
  sourceAssistant: string;
  targetAssistant: string | null;
  projectId: string;
  taskId: string | null;
  completedActions: string[];
  currentState: string;
  modifiedFiles: string[];
  repoRefs: string[];
  commitIds: string[];
  uncommittedRefs: string[];
  commandsExecuted: string[];
  verificationResults: string[];
  unresolvedIssues: string[];
  knownRisks: string[];
  nextSteps: string[];
  requiredPermissions: string[];
  knowledgeRefs: string[];
  checkpointId: string | null;
  createdAt: string;
}

export interface ProjectContextBundle {
  project: {
    id: string;
    name: string;
    slug: string;
    objective: string;
    status: ProjectState;
    priority: Priority;
    requirements: string[];
    specifications: string;
    repoRefs: RepoRef[];
  };
  activeMilestone: Milestone | null;
  completedWork: { id: string; key: string; title: string; completedAt: string | null }[];
  remainingWork: {
    id: string;
    key: string;
    title: string;
    status: TaskStatus;
    priority: Priority;
    assignedAssistantId: string | null;
    blockerReason: string | null;
  }[];
  latestCheckpoint: Checkpoint | null;
  latestHandoff: Handoff | null;
  decisions: { id: string; title: string; summary: string; verification: VerificationStatus }[];
  rules: { id: string; title: string; precedence: RulePrecedence | null; summary: string }[];
  skills: { id: string; title: string; summary: string }[];
  mistakes: { id: string; title: string; preventionFix: string | null | undefined }[];
  knowledge: { id: string; title: string; summary: string; verification: VerificationStatus }[];
  artifacts: { id: string; name: string; location: ArtifactLocation; pathOrUrl: string; checksum: string | null }[];
  nextRecommendedAction: string;
  warnings?: string[];
  freshness?: {
    syncSeq: number;
    latestCheckpointAgeHours: number | null;
    latestHandoffAgeHours: number | null;
    unresolvedConflicts: number;
  };
  tokenEstimate: number;
  generatedAt: string;
}

export interface ProjectDiscoveryMatch {
  project: {
    id: string;
    slug: string;
    name: string;
    status: ProjectState;
    priority: Priority;
    objective: string;
    repoRefs: RepoRef[];
  };
  score: number;
  matchReasons: string[];
  activeTaskCount: number;
  latestHandoffAt: string | null;
}

export interface ProjectChangesSince {
  nextSeq: number;
  hasMore: boolean;
  projectId: string;
  sinceSeq: number;
  currentSeq: number;
  changeCount: number;
  summary: {
    tasksChanged: number;
    docsChanged: number;
    intelligenceChanged: number;
    messagesAdded: number;
    checkpointsAdded: number;
    handoffsAdded: number;
  };
  changes: {
    seq: number;
    entityType: string;
    entityId: string;
    op: "upsert" | "delete";
    version: number;
    deviceId: string;
    title: string;
    at: string;
  }[];
  generatedAt: string;
}

export interface AssistantRecord {
  id: string;
  name: string;
  host: string;
  integrationType: "mcp" | "code-mode" | "cli" | "api" | "manual";
  status: AssistantStatus;
  capabilities: string[];
  assignedProjectIds: string[];
  permissions: string[];
  lastActivityAt: string | null;
  integrationVersion: string;
  runtimeVersion: string | null;
  activeTaskId: string | null;
  recentFailures: string[];
  tokenUsage: { input: number; output: number } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  projectId: string | null;
  title: string;
  rationale: string;
  action: string;
  riskLevel: "low" | "medium" | "high" | "critical";
  requestedBy: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface AutomationRule {
  id: string;
  name: string;
  eventType: string;
  actionType: "notify" | "channel_message" | "webhook";
  target: string;
  enabled: boolean;
  maxDepth: number;
  lastRunAt: string | null;
  runCount: number;
  failureCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactRecord {
  id: string;
  projectId: string;
  name: string;
  kind: "document" | "upload" | "artifact" | "report" | "screenshot" | "build" | "repo_file";
  location: ArtifactLocation;
  pathOrUrl: string;
  checksum: string | null;
  sizeBytes: number | null;
  mimeType: string | null;
  branch: string | null;
  commitSha: string | null;
  prNumber: number | null;
  version: number;
  recordedBy: string;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  correlationId: string;
  actorId: string;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId: string;
  projectId: string | null;
  outcome: "ok" | "denied" | "conflict" | "error";
  detail: string;
  at: string;
}

export interface SyncChange {
  clientMutationId?: string;
  seq: number;
  entityType: string;
  entityId: string;
  projectId: string | null;
  op: "upsert" | "delete";
  version: number;
  deviceId: string;
  payload: unknown;
  at: string;
}

export interface SyncConflict {
  duplicateOf?: string;
  id: string;
  entityType: string;
  entityId: string;
  localVersion: number;
  remoteVersion: number;
  deviceId: string;
  reason: string;
  resolved: boolean;
  resolution: "keep_server" | "accept_client" | "merged" | null;
  createdAt: string;
}

export interface WorkspaceEvent {
  id: string;
  type: string;
  projectId: string | null;
  actorId: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface GlobalSearchResult {
  id: string;
  type:
    | "project"
    | "task"
    | "doc"
    | "database"
    | "message"
    | "artifact"
    | "memory"
    | "rule"
    | "skill"
    | "software"
    | "domain"
    | "lesson"
    | "mistake"
    | "solution"
    | "decision"
    | "handoff";
  title: string;
  snippet: string;
  projectId: string | null;
  href: string;
  score: number;
  updatedAt: string;
}

export interface ComponentHealth {
  id: string;
  label: string;
  status: "healthy" | "degraded" | "unavailable" | "unconfigured" | "unknown";
  latencyMs: number | null;
  message: string | null;
  checkedAt: string;
}

export type ConnectionCategory = "desktop" | "web" | "agent" | "custom";
export type ConnectionMethod =
  | "remote-mcp"
  | "local-mcp"
  | "oauth"
  | "api"
  | "cli"
  | "plugin"
  | "sdk"
  | "custom";
export type PermissionProfile =
  | "readonly"
  | "collaborator"
  | "full_workspace"
  | "custom";

export type ConnectionState =
  | "registered"
  | "authorized"
  | "connected"
  | "available"
  | "running"
  | "waiting"
  | "blocked"
  | "disconnected"
  | "revoked"
  | "unknown";

export interface ConnectionRecord {
  id: string;
  assistantId: string;
  name: string;
  category: ConnectionCategory;
  hostId: string;
  hostLabel: string;
  method: ConnectionMethod;
  profile: PermissionProfile;
  scopes: string[];
  /** null means all authorized projects. */
  allowedProjectIds: string[] | null;
  status: ConnectionState;
  tokenHash: string | null;
  tokenPrefix: string | null;
  refreshTokenHash: string | null;
  tokenExpiresAt: string | null;
  lastUsedAt: string | null;
  lastOp: string | null;
  lastLatencyMs: number | null;
  requestCount: number;
  errorCount: number;
  lastError: string | null;
  enabled: boolean;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  createdAt: string;
}

export interface OAuthAuthCodeRecord {
  codeHash: string;
  clientId: string;
  connectionId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  scopes: string[];
  expiresAt: string;
  used: boolean;
}

export interface DesktopSyncConfig {
  memory: boolean;
  knowledge: boolean;
  rules: boolean;
  skills: boolean;
  softwareIntelligence: boolean;
  projects: boolean;
  tasks: boolean;
  decisions: boolean;
  channels: boolean;
  checkpoints: boolean;
  handoffs: boolean;
  documents: boolean;
  artifacts: boolean;
  preferences: boolean;
}

export interface DesktopDeviceRecord {
  id: string;
  installationId: string;
  connectionId: string;
  accountName: string;
  accountEmail: string;
  workspaceId: string;
  workspaceName: string;
  name: string;
  platform: string;
  appVersion: string;
  status: "online" | "offline" | "revoked";
  syncConfig: DesktopSyncConfig;
  lastSyncSeq: number;
  lastSyncAt: string | null;
  lastSeenAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceStateData {
  historyAvailableFrom?: number;
  schemaVersion: number;
  syncSeq: number;
  taskCounters: Record<string, number>;
  projects: Project[];
  milestones: Milestone[];
  tasks: Task[];
  docs: KnowledgeDoc[];
  intelligence: IntelligenceItem[];
  databases: StructuredDatabase[];
  channels: Channel[];
  messages: ChannelMessage[];
  checkpoints: Checkpoint[];
  handoffs: Handoff[];
  assistants: AssistantRecord[];
  approvals: ApprovalRequest[];
  automations: AutomationRule[];
  artifacts: ArtifactRecord[];
  auditLog: AuditEntry[];
  syncChanges: SyncChange[];
  syncConflicts: SyncConflict[];
  events: WorkspaceEvent[];
  savedSearches: string[];
  connections?: ConnectionRecord[];
  oauthClients?: OAuthClientRecord[];
  oauthCodes?: OAuthAuthCodeRecord[];
  updatedAt: string;
}

export class WorkspaceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "WorkspaceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
