import { AUTONOMOUS_AGENT_INSTRUCTIONS } from "@/lib/agents/providers";
import { getAgentsStore } from "@/lib/agents/store";
import {
  connectDiscoverTools,
  connectExecuteAction,
  connectGetToolSchema,
  isAccountAuthorizedForPrincipal,
} from "@/lib/connect/gateway";
import { getConnectStore } from "@/lib/connect/store";
import { assertScope } from "./security";
import type { WorkspaceStore } from "./store";
import type { IntelligenceKind, Priority, Principal, TaskStatus } from "./types";
import { WorkspaceError } from "./types";

export interface GatewayCapability {
  op: string;
  category:
    | "workspace"
    | "projects"
    | "tasks"
    | "continuity"
    | "knowledge"
    | "databases"
    | "channels"
    | "files"
    | "automations"
    | "insights"
    | "sync"
    | "agents"
    | "connect"
    | "system";
  scope: string;
  summary: string;
  inputHint: string;
  schema: Record<string, unknown>;
}

export const GATEWAY_CAPABILITIES: GatewayCapability[] = [
  // Workspace
  { op: "workspace.overview", category: "workspace", scope: "project:read", summary: "Compact overview of projects, tasks, approvals, intelligence, and sync state", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "workspace.search", category: "workspace", scope: "knowledge:read", summary: "Full-text search across projects, tasks, docs, memories, rules, skills, messages, handoffs", inputHint: "{ query, projectId?, types?, limit? }", schema: { type: "object", required: ["query"], properties: { query: { type: "string" }, projectId: { type: "string" }, types: { type: "array", items: { type: "string" } }, limit: { type: "number" } } } },
  // Projects & milestones
  { op: "project.list", category: "projects", scope: "project:read", summary: "List all authorized projects", inputHint: "{ includeArchived?: boolean }", schema: { type: "object", properties: { includeArchived: { type: "boolean" } } } },
  { op: "project.get", category: "projects", scope: "project:read", summary: "Get project details by ID or slug", inputHint: "{ projectId }", schema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" } } } },
  { op: "project.create", category: "projects", scope: "project:write", summary: "Create a project with dedicated coordination channel", inputHint: "{ name, description?, objective?, requirements?, priority? }", schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" }, objective: { type: "string" }, requirements: { type: "array", items: { type: "string" } }, specifications: { type: "string" }, priority: { type: "string" } } } },
  { op: "project.update", category: "projects", scope: "project:write", summary: "Update project metadata, specs, requirements, or status", inputHint: "{ projectId, ...fields, expectedVersion? }", schema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" }, name: { type: "string" }, description: { type: "string" }, objective: { type: "string" }, specifications: { type: "string" }, requirements: { type: "array", items: { type: "string" } }, status: { type: "string" }, priority: { type: "string" }, expectedVersion: { type: "number" } } } },
  { op: "project.archive", category: "projects", scope: "project:write", summary: "Archive or restore a project", inputHint: "{ projectId, archived?: boolean }", schema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" }, archived: { type: "boolean" } } } },
  { op: "project.discover", category: "continuity", scope: "project:read", summary: "Discover matching projects by natural language, repo URL, local workspace path, or active tasks", inputHint: "{ query?, repoUrl?, workspacePath?, limit? }", schema: { type: "object", properties: { query: { type: "string" }, repoUrl: { type: "string" }, workspacePath: { type: "string" }, limit: { type: "number" } } } },
  { op: "project.context", category: "continuity", scope: "project:read", summary: "Bootstrap compact project continuation bundle with freshness and contradiction diagnostics", inputHint: "{ projectId }", schema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" } } } },
  { op: "project.changes_since", category: "continuity", scope: "project:read", summary: "Compact delta of project changes since a sync sequence cursor", inputHint: "{ projectId, sinceSeq? }", schema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" }, sinceSeq: { type: "number" } } } },
  { op: "milestone.list", category: "projects", scope: "project:read", summary: "List milestones for a project or workspace", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "milestone.create", category: "projects", scope: "project:write", summary: "Create a project milestone", inputHint: "{ projectId, title, description?, dueDate? }", schema: { type: "object", required: ["projectId", "title"], properties: { projectId: { type: "string" }, title: { type: "string" }, description: { type: "string" }, dueDate: { type: "string" } } } },
  // Tasks
  { op: "task.list", category: "tasks", scope: "task:read", summary: "List tasks filtered by project, status, priority, or search", inputHint: "{ projectId?, status?, priority?, search? }", schema: { type: "object", properties: { projectId: { type: "string" }, status: { type: "string" }, priority: { type: "string" }, search: { type: "string" } } } },
  { op: "task.get", category: "tasks", scope: "task:read", summary: "Get a task by ID or key (e.g. PROJ-1)", inputHint: "{ taskId }", schema: { type: "object", required: ["taskId"], properties: { taskId: { type: "string" } } } },
  { op: "task.create", category: "tasks", scope: "task:write", summary: "Create a task with acceptance criteria and dependencies", inputHint: "{ projectId, title, description?, priority?, dueDate?, acceptanceCriteria?, dependencyIds? }", schema: { type: "object", required: ["projectId", "title"], properties: { projectId: { type: "string" }, title: { type: "string" }, description: { type: "string" }, priority: { type: "string" }, dueDate: { type: "string" }, acceptanceCriteria: { type: "array", items: { type: "string" } }, dependencyIds: { type: "array", items: { type: "string" } } } } },
  { op: "task.update", category: "tasks", scope: "task:write", summary: "Update task state (validates leaseToken, version & evidence gate)", inputHint: "{ taskId, status?, blockerReason?, leaseToken?, expectedVersion? }", schema: { type: "object", required: ["taskId"], properties: { taskId: { type: "string" }, title: { type: "string" }, description: { type: "string" }, status: { type: "string" }, priority: { type: "string" }, blockerReason: { type: "string" }, leaseToken: { type: "string" }, expectedVersion: { type: "number" } } } },
  { op: "task.claim", category: "tasks", scope: "task:claim", summary: "Acquire an exclusive lease to work on a task", inputHint: "{ taskId, assistantId?, assistantName?, leaseMs? }", schema: { type: "object", required: ["taskId"], properties: { taskId: { type: "string" }, assistantId: { type: "string" }, assistantName: { type: "string" }, leaseMs: { type: "number" } } } },
  { op: "task.heartbeat", category: "tasks", scope: "task:claim", summary: "Renew an active task lease", inputHint: "{ taskId, leaseToken, extendMs? }", schema: { type: "object", required: ["taskId", "leaseToken"], properties: { taskId: { type: "string" }, leaseToken: { type: "string" }, extendMs: { type: "number" } } } },
  { op: "task.release", category: "tasks", scope: "task:claim", summary: "Release a task lease", inputHint: "{ taskId }", schema: { type: "object", required: ["taskId"], properties: { taskId: { type: "string" } } } },
  { op: "task.comment", category: "tasks", scope: "task:write", summary: "Post a comment on a task", inputHint: "{ taskId, body }", schema: { type: "object", required: ["taskId", "body"], properties: { taskId: { type: "string" }, body: { type: "string" } } } },
  { op: "task.evidence", category: "tasks", scope: "task:write", summary: "Record passing or failing verification evidence on a task", inputHint: "{ taskId, summary, commands?, passed, artifactIds? }", schema: { type: "object", required: ["taskId", "summary", "passed"], properties: { taskId: { type: "string" }, summary: { type: "string" }, commands: { type: "array", items: { type: "string" } }, passed: { type: "boolean" }, artifactIds: { type: "array", items: { type: "string" } } } } },
  { op: "task.delete", category: "tasks", scope: "task:write", summary: "Delete a task and emit a sync tombstone", inputHint: "{ taskId }", schema: { type: "object", required: ["taskId"], properties: { taskId: { type: "string" } } } },
  // Docs & knowledge
  { op: "doc.list", category: "knowledge", scope: "knowledge:read", summary: "List Markdown knowledge documents", inputHint: "{ projectId?, search? }", schema: { type: "object", properties: { projectId: { type: "string" }, search: { type: "string" } } } },
  { op: "doc.get", category: "knowledge", scope: "knowledge:read", summary: "Fetch a full Markdown document with versions and backlinks", inputHint: "{ id }", schema: { type: "object", required: ["id"], properties: { id: { type: "string" } } } },
  { op: "doc.get_section", category: "knowledge", scope: "knowledge:read", summary: "Fetch a specific Markdown heading section without loading the entire document", inputHint: "{ id, heading }", schema: { type: "object", required: ["id", "heading"], properties: { id: { type: "string" }, heading: { type: "string" } } } },
  { op: "doc.create", category: "knowledge", scope: "knowledge:write", summary: "Create a versioned Markdown knowledge document (supports parentId nesting & [[backlinks]])", inputHint: "{ title, content, projectId?, parentId?, scope?, tags? }", schema: { type: "object", required: ["title", "content"], properties: { title: { type: "string" }, content: { type: "string" }, projectId: { type: "string" }, parentId: { type: "string" }, scope: { type: "string" }, tags: { type: "array", items: { type: "string" } } } } },
  { op: "doc.update", category: "knowledge", scope: "knowledge:write", summary: "Update a Markdown document (creates new immutable version; supports expectedVersion)", inputHint: "{ id, title?, content?, parentId?, summary?, verification?, expectedVersion? }", schema: { type: "object", required: ["id"], properties: { id: { type: "string" }, title: { type: "string" }, content: { type: "string" }, parentId: { type: "string" }, summary: { type: "string" }, verification: { type: "string" }, expectedVersion: { type: "number" } } } },
  { op: "doc.patch_section", category: "knowledge", scope: "knowledge:write", summary: "Revision-aware surgical patch of a single Markdown section heading", inputHint: "{ id, heading, content, expectedVersion?, summary? }", schema: { type: "object", required: ["id", "heading", "content"], properties: { id: { type: "string" }, heading: { type: "string" }, content: { type: "string" }, expectedVersion: { type: "number" }, summary: { type: "string" } } } },
  { op: "doc.delete", category: "knowledge", scope: "knowledge:write", summary: "Delete a knowledge document and emit a sync tombstone", inputHint: "{ id }", schema: { type: "object", required: ["id"], properties: { id: { type: "string" } } } },
  { op: "knowledge.search", category: "knowledge", scope: "knowledge:read", summary: "Search docs, memories, rules, skills, decisions, and handoffs", inputHint: "{ query, projectId?, types?, limit? }", schema: { type: "object", required: ["query"], properties: { query: { type: "string" }, projectId: { type: "string" }, types: { type: "array", items: { type: "string" } }, limit: { type: "number" } } } },
  { op: "knowledge.contribute", category: "knowledge", scope: "memory:write", summary: "Contribute memory, lesson, mistake, solution, decision, software/domain intel", inputHint: "{ kind, title, content, scope?, projectId?, preventionFix? }", schema: { type: "object", required: ["kind", "title", "content"], properties: { kind: { type: "string" }, title: { type: "string" }, content: { type: "string" }, scope: { type: "string" }, projectId: { type: "string" }, tags: { type: "array", items: { type: "string" } }, preventionFix: { type: "string" } } } },
  { op: "knowledge.supersede", category: "knowledge", scope: "memory:write", summary: "Correct and supersede an existing intelligence record", inputHint: "{ priorId, content, title?, preventionFix? }", schema: { type: "object", required: ["priorId", "content"], properties: { priorId: { type: "string" }, content: { type: "string" }, title: { type: "string" }, preventionFix: { type: "string" } } } },
  { op: "memory.list", category: "knowledge", scope: "memory:read", summary: "List permanent memories, preferences, and decisions", inputHint: "{ projectId?, search? }", schema: { type: "object", properties: { projectId: { type: "string" }, search: { type: "string" } } } },
  { op: "rules.list", category: "knowledge", scope: "rules:read", summary: "List effective rules (global + project scope)", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "rules.propose", category: "knowledge", scope: "rules:propose", summary: "Propose a new rule (submitted as unverified for owner activation)", inputHint: "{ title, content, precedence?, projectId? }", schema: { type: "object", required: ["title", "content"], properties: { title: { type: "string" }, content: { type: "string" }, precedence: { type: "string" }, projectId: { type: "string" } } } },
  { op: "skills.list", category: "knowledge", scope: "skills:read", summary: "List verified reusable skills", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "mistakes.list", category: "knowledge", scope: "memory:read", summary: "List recorded mistakes and verified prevention fixes", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  // Databases
  { op: "database.list", category: "databases", scope: "databases:read", summary: "List structured databases and record counts", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "database.query", category: "databases", scope: "databases:read", summary: "Query a structured database with computed rollups, formulas, filtering, and sorting", inputHint: "{ dbId, filterText?, filterProperty?, filterValue?, sortBy?, sortDir?, limit? }", schema: { type: "object", required: ["dbId"], properties: { dbId: { type: "string" }, filterText: { type: "string" }, filterProperty: { type: "string" }, filterValue: { type: "string" }, sortBy: { type: "string" }, sortDir: { type: "string" }, limit: { type: "number" } } } },
  { op: "database.create", category: "databases", scope: "databases:write", summary: "Create a structured typed database", inputHint: "{ name, description?, projectId? }", schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" }, projectId: { type: "string" } } } },
  { op: "database.property.add", category: "databases", scope: "databases:write", summary: "Add a typed property (text/number/select/multi_select/status/date/checkbox/url/relation/rollup/formula)", inputHint: "{ dbId, name, type, options?, relationDbId?, formulaExpression? }", schema: { type: "object", required: ["dbId", "name", "type"], properties: { dbId: { type: "string" }, name: { type: "string" }, type: { type: "string" }, options: { type: "array", items: { type: "string" } }, relationDbId: { type: "string" }, rollupRelationPropertyId: { type: "string" }, rollupTargetPropertyId: { type: "string" }, rollupAggregation: { type: "string" }, formulaExpression: { type: "string" } } } },
  { op: "database.record.create", category: "databases", scope: "databases:write", summary: "Add a record to a structured database", inputHint: "{ dbId, values }", schema: { type: "object", required: ["dbId", "values"], properties: { dbId: { type: "string" }, values: { type: "object" } } } },
  { op: "database.record.update", category: "databases", scope: "databases:write", summary: "Update a record in a structured database", inputHint: "{ dbId, recordId, values }", schema: { type: "object", required: ["dbId", "recordId", "values"], properties: { dbId: { type: "string" }, recordId: { type: "string" }, values: { type: "object" } } } },
  { op: "database.record.delete", category: "databases", scope: "databases:write", summary: "Delete a record from a structured database", inputHint: "{ dbId, recordId }", schema: { type: "object", required: ["dbId", "recordId"], properties: { dbId: { type: "string" }, recordId: { type: "string" } } } },
  // Channels
  { op: "channel.list", category: "channels", scope: "channels:read", summary: "List accessible coordination channels", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "channel.create", category: "channels", scope: "channels:write", summary: "Create a project, general, or private channel", inputHint: "{ name, description?, kind?, projectId? }", schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" }, kind: { type: "string" }, projectId: { type: "string" } } } },
  { op: "channel.messages", category: "channels", scope: "channels:read", summary: "Read messages from a channel with cursor pagination, thread filter, and search", inputHint: "{ channelId, afterId?, since?, threadRootId?, savedOnly?, search?, limit? }", schema: { type: "object", required: ["channelId"], properties: { channelId: { type: "string" }, afterId: { type: "string" }, since: { type: "string" }, threadRootId: { type: "string" }, savedOnly: { type: "boolean" }, search: { type: "string" }, limit: { type: "number" } } } },
  { op: "channel.post", category: "channels", scope: "channels:write", summary: "Post a structured message to a channel (deduplicated via clientEventId)", inputHint: "{ channelId, body, kind?, threadRootId?, clientEventId? }", schema: { type: "object", required: ["channelId", "body"], properties: { channelId: { type: "string" }, body: { type: "string" }, kind: { type: "string" }, threadRootId: { type: "string" }, clientEventId: { type: "string" } } } },
  { op: "channel.message.edit", category: "channels", scope: "channels:write", summary: "Edit an existing channel message", inputHint: "{ messageId, body }", schema: { type: "object", required: ["messageId", "body"], properties: { messageId: { type: "string" }, body: { type: "string" } } } },
  { op: "channel.message.delete", category: "channels", scope: "channels:write", summary: "Delete a channel message and emit a sync tombstone", inputHint: "{ messageId }", schema: { type: "object", required: ["messageId"], properties: { messageId: { type: "string" } } } },
  { op: "channel.promote", category: "channels", scope: "channels:write", summary: "Promote a channel message to a task, decision, memory, lesson, or doc", inputHint: "{ messageId, target, projectId?, title? }", schema: { type: "object", required: ["messageId", "target"], properties: { messageId: { type: "string" }, target: { type: "string" }, projectId: { type: "string" }, title: { type: "string" } } } },
  // Continuity
  { op: "checkpoint.list", category: "continuity", scope: "continuity:read", summary: "List saved project checkpoints", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "checkpoint.create", category: "continuity", scope: "continuity:write", summary: "Save a project checkpoint snapshot", inputHint: "{ projectId, label, summary, commitSha?, branch?, verificationPassed? }", schema: { type: "object", required: ["projectId", "label", "summary"], properties: { projectId: { type: "string" }, label: { type: "string" }, summary: { type: "string" }, commitSha: { type: "string" }, branch: { type: "string" }, verificationPassed: { type: "boolean" } } } },
  { op: "handoff.list", category: "continuity", scope: "continuity:read", summary: "List versioned handoffs for a project or workspace", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "handoff.latest", category: "continuity", scope: "continuity:read", summary: "Fetch the latest handoff for a project", inputHint: "{ projectId }", schema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" } } } },
  { op: "handoff.create", category: "continuity", scope: "continuity:write", summary: "Create a structured cross-assistant handoff record", inputHint: "{ projectId, currentState, completedActions, nextSteps, ... }", schema: { type: "object", required: ["projectId", "currentState"], properties: { projectId: { type: "string" }, taskId: { type: "string" }, sourceAssistant: { type: "string" }, targetAssistant: { type: "string" }, completedActions: { type: "array", items: { type: "string" } }, currentState: { type: "string" }, modifiedFiles: { type: "array", items: { type: "string" } }, repoRefs: { type: "array", items: { type: "string" } }, commitIds: { type: "array", items: { type: "string" } }, commandsExecuted: { type: "array", items: { type: "string" } }, verificationResults: { type: "array", items: { type: "string" } }, unresolvedIssues: { type: "array", items: { type: "string" } }, knownRisks: { type: "array", items: { type: "string" } }, nextSteps: { type: "array", items: { type: "string" } }, knowledgeRefs: { type: "array", items: { type: "string" } }, checkpointId: { type: "string" } } } },
  // Files & artifacts
  { op: "artifact.list", category: "files", scope: "files:read", summary: "List project artifacts and repo references", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "artifact.register", category: "files", scope: "files:write", summary: "Register a reference only (does not copy file bytes). Explicit bytes: POST /api/workspace/artifacts/upload to private HiDrive", inputHint: "{ projectId, name, location, pathOrUrl, checksum?, branch?, commitSha? }", schema: { type: "object", required: ["projectId", "name", "location", "pathOrUrl"], properties: { projectId: { type: "string" }, name: { type: "string" }, location: { type: "string", enum: ["cloud", "local", "git", "external"] }, pathOrUrl: { type: "string" }, checksum: { type: "string" }, branch: { type: "string" }, commitSha: { type: "string" } } } },
  // Automations & approvals
  { op: "automation.list", category: "automations", scope: "automations:read", summary: "List automation rules", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "automation.create", category: "automations", scope: "automations:execute", summary: "Create an event-driven automation rule", inputHint: "{ name, eventType, actionType, target }", schema: { type: "object", required: ["name", "eventType", "actionType", "target"], properties: { name: { type: "string" }, eventType: { type: "string" }, actionType: { type: "string" }, target: { type: "string" } } } },
  { op: "approval.list", category: "automations", scope: "automations:read", summary: "List pending and historical approvals", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "approval.request", category: "automations", scope: "automations:execute", summary: "Request human approval for a consequential action", inputHint: "{ title, rationale, action, riskLevel?, projectId? }", schema: { type: "object", required: ["title", "rationale", "action"], properties: { title: { type: "string" }, rationale: { type: "string" }, action: { type: "string" }, riskLevel: { type: "string" }, projectId: { type: "string" } } } },
  // Insights, sync, diagnostics
  { op: "analytics.get", category: "insights", scope: "analytics:read", summary: "Real project, task, AI, and knowledge analytics", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "sync.pull", category: "sync", scope: "sync:read", summary: "Pull incremental sync changes since sequence cursor", inputHint: "{ sinceSeq?: number }", schema: { type: "object", properties: { sinceSeq: { type: "number" } } } },
  { op: "sync.push", category: "sync", scope: "sync:write", summary: "Push offline changes with conflict detection", inputHint: "{ deviceId, changes }", schema: { type: "object", required: ["deviceId", "changes"], properties: { deviceId: { type: "string" }, changes: { type: "array" } } } },
  { op: "audit.list", category: "sync", scope: "sync:read", summary: "Read recent secret-redacted audit entries", inputHint: "{ limit?: number }", schema: { type: "object", properties: { limit: { type: "number" } } } },
  { op: "diagnostics", category: "system", scope: "integrations:read", summary: "Inspect workspace health, schema version, and counts", inputHint: "{}", schema: { type: "object", properties: {} } },
  // UNRIFT Connect — Universal Integration Marketplace & Shared Tool Execution
  { op: "connect.apps.list", category: "connect", scope: "integrations:read", summary: "Search and browse discoverable UNRIFT Connect applications and connectors", inputHint: "{ query?, category?, providerKind?, limit? }", schema: { type: "object", properties: { query: { type: "string" }, category: { type: "string" }, providerKind: { type: "string" }, limit: { type: "number" } } } },
  { op: "connect.accounts.list", category: "connect", scope: "integrations:read", summary: "List connected external accounts authorized for this assistant", inputHint: "{ appSlug?, projectId? }", schema: { type: "object", properties: { appSlug: { type: "string" }, projectId: { type: "string" } } } },
  { op: "connect.tools.search", category: "connect", scope: "integrations:read", summary: "Discover external tools across connected apps without loading all schemas", inputHint: "{ query?, appSlug?, category?, access?, projectId?, limit? }", schema: { type: "object", properties: { query: { type: "string" }, appSlug: { type: "string" }, category: { type: "string" }, access: { type: "string", enum: ["read", "write", "destructive"] }, projectId: { type: "string" }, limit: { type: "number" } } } },
  { op: "connect.tools.schema", category: "connect", scope: "integrations:read", summary: "Retrieve exact input schema and authorized accounts for a specific external action", inputHint: "{ actionId }", schema: { type: "object", required: ["actionId"], properties: { actionId: { type: "string" } } } },
  { op: "connect.tools.execute", category: "connect", scope: "integrations:execute", summary: "Execute an authorized external app action through the UNRIFT Connect gateway", inputHint: "{ actionId, args?, accountId?, projectId?, idempotencyKey?, confirmDestructive? }", schema: { type: "object", required: ["actionId"], properties: { actionId: { type: "string" }, args: { type: "object" }, accountId: { type: "string" }, projectId: { type: "string" }, idempotencyKey: { type: "string" }, confirmDestructive: { type: "boolean" } } } },
  { op: "connect.tools.batch", category: "connect", scope: "integrations:execute", summary: "Execute up to 5 authorized external actions in a bounded sequential batch", inputHint: "{ calls: [{ actionId, args?, accountId?, projectId?, idempotencyKey? }] }", schema: { type: "object", required: ["calls"], properties: { calls: { type: "array", items: { type: "object" } } } } },
  { op: "connect.health", category: "connect", scope: "integrations:read", summary: "Inspect UNRIFT Connect provider backends, connected accounts, and execution policy", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "connect.project.bindings", category: "connect", scope: "integrations:read", summary: "List external accounts and resources bound to a project", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
  { op: "connect.activity", category: "connect", scope: "integrations:read", summary: "Inspect recent UNRIFT Connect tool executions and webhook events", inputHint: "{ limit? }", schema: { type: "object", properties: { limit: { type: "number" } } } },
  { op: "connect.policy.get", category: "connect", scope: "integrations:read", summary: "Read workspace UNRIFT Connect assistant sharing and safety policy", inputHint: "{}", schema: { type: "object", properties: {} } },
  // UNRIFT Agent — Persistent Autonomous Agent Identity, Memory, Messaging, Delegation & Locality
  { op: "agent.self", category: "agents", scope: "agent:read", summary: "Bootstrap own persistent Agent ID, provider capabilities, assigned projects, open tasks, messages, handoffs, and instructions", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "agent.list", category: "agents", scope: "agent:read", summary: "List peer autonomous agents registered in the workspace (non-sensitive identity & role metadata only)", inputHint: "{ providerId?, role? }", schema: { type: "object", properties: { providerId: { type: "string" }, role: { type: "string" } } } },
  { op: "agent.heartbeat", category: "agents", scope: "agent:write", summary: "Record real agent heartbeat, current task, model metadata, and execution instance status", inputHint: "{ status?, taskId?, projectId?, summary?, modelName?, executionId?, checkpointId? }", schema: { type: "object", properties: { status: { type: "string" }, taskId: { type: "string" }, projectId: { type: "string" }, summary: { type: "string" }, modelName: { type: "string" }, executionId: { type: "string" }, checkpointId: { type: "string" } } } },
  { op: "agent.memory.list", category: "agents", scope: "agent:memory", summary: "Read own private agent working memory (separate from canonical shared intelligence)", inputHint: "{}", schema: { type: "object", properties: {} } },
  { op: "agent.memory.write", category: "agents", scope: "agent:memory", summary: "Store a private agent working note (isolated from shared facts)", inputHint: "{ title, content, projectId?, category?, tags? }", schema: { type: "object", required: ["title", "content"], properties: { title: { type: "string" }, content: { type: "string" }, projectId: { type: "string" }, category: { type: "string" }, tags: { type: "array", items: { type: "string" } } } } },
  { op: "agent.memory.promote", category: "agents", scope: "memory:write", summary: "Propose a private agent memory for canonical shared intelligence (always submitted unverified with provenance)", inputHint: "{ memoryId, kind? }", schema: { type: "object", required: ["memoryId"], properties: { memoryId: { type: "string" }, kind: { type: "string" } } } },
  { op: "agent.message.list", category: "agents", scope: "agent:read", summary: "List structured agent-to-agent messages, collaboration requests, delegations, and handoffs", inputHint: "{ projectId?, limit? }", schema: { type: "object", properties: { projectId: { type: "string" }, limit: { type: "number" } } } },
  { op: "agent.message.send", category: "agents", scope: "agent:communicate", summary: "Send a structured message, review request, blocker, finding, or handoff notice to another agent or workspace", inputHint: "{ toAgentId?, kind?, subject?, body, projectId?, taskId?, handoffId? }", schema: { type: "object", required: ["body"], properties: { toAgentId: { type: "string" }, kind: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, projectId: { type: "string" }, taskId: { type: "string" }, handoffId: { type: "string" } } } },
  { op: "agent.knowledge.propose", category: "agents", scope: "memory:write", summary: "Submit collective learning proposal (research, discovery, hypothesis, recommendation, or rejected approach) as unverified with strict provenance", inputHint: "{ title, content, classification?, kind?, projectId?, tags? }", schema: { type: "object", required: ["title", "content"], properties: { title: { type: "string" }, content: { type: "string" }, classification: { type: "string", enum: ["observation", "hypothesis", "recommendation", "rejected_approach", "solution", "mistake"] }, kind: { type: "string" }, projectId: { type: "string" }, tags: { type: "array", items: { type: "string" } } } } },
  { op: "agent.task.delegate", category: "agents", scope: "agent:delegate", summary: "Delegate an authorized task to another registered autonomous agent with a structured handoff message", inputHint: "{ taskId, targetAgentId, note }", schema: { type: "object", required: ["taskId", "targetAgentId", "note"], properties: { taskId: { type: "string" }, targetAgentId: { type: "string" }, note: { type: "string" } } } },
  { op: "agent.resources.classify", category: "agents", scope: "agent:read", summary: "Classify workspace/project resources as cloud, synced, or local_only so agents honestly report offline Desktop resources", inputHint: "{ projectId? }", schema: { type: "object", properties: { projectId: { type: "string" } } } },
];

export function gatewaySearch(query = "", category?: string): Omit<GatewayCapability, "schema">[] {
  const q = query.trim().toLowerCase();
  return GATEWAY_CAPABILITIES.filter((cap) => {
    if (category && cap.category !== category) return false;
    if (!q) return true;
    return `${cap.op} ${cap.category} ${cap.summary} ${cap.inputHint}`.toLowerCase().includes(q);
  }).map(({ schema: _s, ...compact }) => compact);
}

export function gatewaySchema(op: string): GatewayCapability | null {
  return GATEWAY_CAPABILITIES.find((c) => c.op === op) ?? null;
}

export async function gatewayExecute(
  store: WorkspaceStore,
  op: string,
  args: Record<string, unknown>,
  principal: Principal,
): Promise<unknown> {
  const cap = GATEWAY_CAPABILITIES.find((c) => c.op === op);
  if (!cap) {
    throw new WorkspaceError("NOT_FOUND", `Unknown gateway operation: ${op}`, 404);
  }
  // Strict backend scope check on every single operation (supports wildcard "*" for owner/tests).
  if (!principal.scopes.includes("*")) {
    assertScope(principal, cap.scope);
  }

  const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  const arr = (k: string) => (Array.isArray(args[k]) ? (args[k] as unknown[]).map(String) : []);

  switch (op) {
    case "workspace.overview": {
      const [projects, tasks, approvals, health] = await Promise.all([
        store.listProjects(principal),
        store.listTasks({}, principal),
        store.listApprovals(),
        store.health(),
      ]);
      return {
        projects: projects.map((p) => ({ id: p.id, name: p.name, slug: p.slug, status: p.status, priority: p.priority })),
        tasksSummary: {
          total: tasks.length,
          inProgress: tasks.filter((t) => t.status === "in_progress").length,
          ready: tasks.filter((t) => t.status === "ready").length,
          blocked: tasks.filter((t) => t.status === "blocked").length,
          done: tasks.filter((t) => t.status === "done" || t.status === "verified").length,
        },
        pendingApprovals: approvals.filter((a) => a.status === "pending").length,
        syncSeq: health.syncSeq,
        counts: health.counts,
      };
    }
    case "workspace.search":
    case "knowledge.search":
      return store.search(
        str("query"),
        { projectId: str("projectId") || undefined, types: arr("types"), limit: typeof args.limit === "number" ? args.limit : 25 },
        principal,
      );
    case "project.list":
      return store.listProjects(principal, Boolean(args.includeArchived));
    case "project.get":
      return store.getProject(str("projectId"), principal);
    case "project.create":
      return store.createProject(
        {
          name: str("name"),
          description: str("description"),
          objective: str("objective"),
          requirements: arr("requirements"),
          specifications: str("specifications"),
          priority: (str("priority") as Priority) || undefined,
        },
        principal,
      );
    case "project.update":
      return store.updateProject(str("projectId"), args as never, principal);
    case "project.archive":
      return store.updateProject(str("projectId"), { archived: args.archived !== false }, principal);
    case "project.discover":
      return store.discoverProjects(
        {
          query: str("query") || undefined,
          repoUrl: str("repoUrl") || undefined,
          workspacePath: str("workspacePath") || undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        },
        principal,
      );
    case "project.context":
      return store.buildProjectContext(str("projectId"), principal);
    case "project.changes_since":
      return store.getProjectChangesSince(str("projectId"), typeof args.sinceSeq === "number" ? args.sinceSeq : 0, principal);
    case "milestone.list":
      return store.listMilestones(str("projectId") || undefined, principal);
    case "milestone.create":
      return store.createMilestone(
        { projectId: str("projectId"), title: str("title"), description: str("description"), dueDate: str("dueDate") || null },
        principal,
      );
    case "task.list":
      return store.listTasks(
        { projectId: str("projectId") || undefined, status: (str("status") as TaskStatus) || undefined, priority: (str("priority") as Priority) || undefined, search: str("search") || undefined },
        principal,
      );
    case "task.get":
      return store.getTask(str("taskId"), principal);
    case "task.create":
      return store.createTask(
        {
          projectId: str("projectId"),
          title: str("title"),
          description: str("description"),
          priority: (str("priority") as Priority) || undefined,
          dueDate: str("dueDate") || null,
          acceptanceCriteria: arr("acceptanceCriteria"),
          dependencyIds: arr("dependencyIds"),
        },
        principal,
      );
    case "task.update":
      return store.updateTask(
        str("taskId"),
        {
          title: str("title") || undefined,
          description: typeof args.description === "string" ? args.description : undefined,
          status: (str("status") as TaskStatus) || undefined,
          priority: (str("priority") as Priority) || undefined,
          blockerReason: typeof args.blockerReason === "string" ? args.blockerReason : undefined,
          leaseToken: typeof args.leaseToken === "string" ? args.leaseToken : undefined,
          expectedVersion: typeof args.expectedVersion === "number" ? args.expectedVersion : undefined,
        },
        principal,
      );
    case "task.claim":
      return store.claimTask(
        str("taskId"),
        str("assistantId") || principal.id,
        str("assistantName") || principal.name,
        typeof args.leaseMs === "number" ? args.leaseMs : undefined,
        principal,
      );
    case "task.heartbeat":
      return store.heartbeatTask(
        str("taskId"),
        str("leaseToken"),
        typeof args.extendMs === "number" ? args.extendMs : undefined,
        principal,
      );
    case "task.release":
      return store.releaseTask(str("taskId"), principal);
    case "task.comment":
      return store.addTaskComment(str("taskId"), str("body"), principal);
    case "task.evidence":
      return store.addTaskEvidence(
        str("taskId"),
        { summary: str("summary"), commands: arr("commands"), passed: Boolean(args.passed), artifactIds: arr("artifactIds") },
        principal,
      );
    case "task.delete":
      return store.deleteTask(str("taskId"), principal);
    case "doc.list":
      return store.listDocs({ projectId: str("projectId") || undefined, search: str("search") || undefined }, principal);
    case "doc.get":
      return store.getDoc(str("id"), principal);
    case "doc.get_section":
      return store.getDocSection(str("id"), str("heading"), principal);
    case "doc.create":
      return store.createDoc(
        {
          title: str("title"),
          content: str("content"),
          projectId: str("projectId") || null,
          parentId: str("parentId") || null,
          scope: str("scope") === "project" ? "project" : "global",
          tags: arr("tags"),
        },
        principal,
      );
    case "doc.update":
      return store.updateDoc(str("id"), args as never, principal);
    case "doc.patch_section":
      return store.patchDocSection(
        str("id"),
        {
          heading: str("heading"),
          content: str("content"),
          expectedVersion: typeof args.expectedVersion === "number" ? args.expectedVersion : undefined,
          summary: str("summary") || undefined,
        },
        principal,
      );
    case "doc.delete":
      return store.deleteDoc(str("id"), principal);
    case "knowledge.contribute":
      return store.createIntelligence(
        {
          kind: (str("kind") || "memory") as IntelligenceKind,
          title: str("title"),
          content: str("content"),
          summary: str("summary") || undefined,
          scope: str("scope") === "project" ? "project" : "global",
          projectId: str("projectId") || null,
          tags: arr("tags"),
          verification: "unverified", // Governance: AI contributions remain unverified until owner confirms
          preventionFix: str("preventionFix") || null,
          rootCause: str("rootCause") || null,
          errorSignature: str("errorSignature") || null,
        },
        principal,
      );
    case "knowledge.supersede":
      return store.supersedeIntelligence(
        str("priorId"),
        { title: str("title") || undefined, content: str("content"), summary: str("summary") || undefined, verification: "unverified", preventionFix: str("preventionFix") || undefined },
        principal,
      );
    case "memory.list":
      return store.listIntelligence({ projectId: str("projectId") || undefined, search: str("search") || undefined }, principal);
    case "rules.list":
      return store.listIntelligence({ kind: "rule", projectId: str("projectId") || undefined }, principal);
    case "rules.propose":
      return store.createIntelligence(
        {
          kind: "rule",
          title: str("title"),
          content: str("content"),
          precedence: (str("precedence") as never) || "contextual",
          scope: str("projectId") ? "project" : "global",
          projectId: str("projectId") || null,
          verification: "unverified", // Hard rule activation remains owner-controlled
        },
        principal,
      );
    case "skills.list":
      return store.listIntelligence({ kind: "skill", projectId: str("projectId") || undefined }, principal);
    case "mistakes.list":
      return store.listIntelligence({ kind: "mistake", projectId: str("projectId") || undefined }, principal);
    case "database.list":
      return store.listDatabases(str("projectId") || undefined, principal);
    case "database.query":
      return store.queryDatabase(
        str("dbId"),
        {
          filterText: str("filterText") || undefined,
          filterProperty: str("filterProperty") || undefined,
          filterValue: typeof args.filterValue === "string" ? args.filterValue : undefined,
          sortBy: str("sortBy") || undefined,
          sortDir: str("sortDir") === "desc" ? "desc" : "asc",
          limit: typeof args.limit === "number" ? args.limit : undefined,
        },
        principal,
      );
    case "database.create":
      return store.createDatabase({ name: str("name"), description: str("description"), projectId: str("projectId") || null }, principal);
    case "database.property.add":
      return store.addDatabaseProperty(
        str("dbId"),
        {
          name: str("name"),
          type: (str("type") || "text") as never,
          options: arr("options").length ? arr("options") : undefined,
          relationDbId: str("relationDbId") || undefined,
          rollupRelationPropertyId: str("rollupRelationPropertyId") || undefined,
          rollupTargetPropertyId: str("rollupTargetPropertyId") || undefined,
          rollupAggregation: (str("rollupAggregation") as never) || undefined,
          formulaExpression: str("formulaExpression") || undefined,
        },
        principal,
      );
    case "database.record.create":
      return store.addDatabaseRecord(str("dbId"), (args.values && typeof args.values === "object" ? args.values : {}) as never, principal);
    case "database.record.update":
      return store.updateDatabaseRecord(str("dbId"), str("recordId"), (args.values && typeof args.values === "object" ? args.values : {}) as never, principal);
    case "database.record.delete":
      return store.deleteDatabaseRecord(str("dbId"), str("recordId"), principal);
    case "channel.list":
      return store.listChannels(principal);
    case "channel.create":
      return store.createChannel({ name: str("name"), description: str("description"), kind: (str("kind") as never) || undefined, projectId: str("projectId") || null }, principal);
    case "channel.messages":
      return store.listMessages(str("channelId"), principal, {
        afterId: str("afterId") || undefined,
        since: str("since") || undefined,
        threadRootId: str("threadRootId") || undefined,
        savedOnly: Boolean(args.savedOnly),
        search: str("search") || undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
    case "channel.post":
      return store.postMessage({ channelId: str("channelId"), body: str("body"), kind: (str("kind") as never) || "message", threadRootId: str("threadRootId") || null, clientEventId: str("clientEventId") || null }, principal);
    case "channel.message.edit":
      return store.editMessage(str("messageId"), str("body"), principal);
    case "channel.message.delete":
      return store.deleteMessage(str("messageId"), principal);
    case "channel.promote":
      return store.promoteMessage(str("messageId"), (str("target") || "task") as never, { projectId: str("projectId") || null, title: str("title") || undefined }, principal);
    case "checkpoint.list":
      return store.listCheckpoints(str("projectId") || undefined, principal);
    case "checkpoint.create":
      return store.createCheckpoint({ projectId: str("projectId"), label: str("label"), summary: str("summary"), commitSha: str("commitSha") || null, branch: str("branch") || null, verificationPassed: Boolean(args.verificationPassed) }, principal);
    case "handoff.list":
    case "handoff.latest": {
      const list = await store.listHandoffs(str("projectId") || undefined, principal);
      return op === "handoff.latest" ? list[0] ?? null : list;
    }
    case "handoff.create":
      return store.createHandoff(
        {
          projectId: str("projectId"),
          taskId: str("taskId") || null,
          sourceAssistant: str("sourceAssistant") || principal.name,
          targetAssistant: str("targetAssistant") || null,
          completedActions: arr("completedActions"),
          currentState: str("currentState"),
          modifiedFiles: arr("modifiedFiles"),
          repoRefs: arr("repoRefs"),
          commitIds: arr("commitIds"),
          uncommittedRefs: arr("uncommittedRefs"),
          commandsExecuted: arr("commandsExecuted"),
          verificationResults: arr("verificationResults"),
          unresolvedIssues: arr("unresolvedIssues"),
          knownRisks: arr("knownRisks"),
          nextSteps: arr("nextSteps"),
          requiredPermissions: arr("requiredPermissions"),
          knowledgeRefs: arr("knowledgeRefs"),
          checkpointId: str("checkpointId") || null,
        },
        principal,
      );
    case "artifact.list":
      return store.listArtifacts(str("projectId") || undefined, principal);
    case "artifact.register":
      return store.registerArtifact(
        { projectId: str("projectId"), name: str("name"), location: (str("location") as never) || "git", pathOrUrl: str("pathOrUrl"), checksum: str("checksum") || null, branch: str("branch") || null, commitSha: str("commitSha") || null },
        principal,
      );
    case "automation.list":
      return store.listAutomations();
    case "automation.create":
      return store.createAutomation({ name: str("name"), eventType: str("eventType"), actionType: (str("actionType") as never) || "channel_message", target: str("target") }, principal);
    case "approval.list":
      return store.listApprovals();
    case "approval.request":
      return store.createApproval({ projectId: str("projectId") || null, title: str("title"), rationale: str("rationale"), action: str("action"), riskLevel: (str("riskLevel") as never) || "medium" }, principal);
    case "analytics.get":
      return store.getAnalytics(principal);
    case "sync.pull":
      return store.getSyncState(typeof args.sinceSeq === "number" ? args.sinceSeq : 0, {limit:200}, principal);
    case "sync.push":
      return store.pushSyncChanges(str("deviceId") || principal.id, Array.isArray(args.changes) ? (args.changes as never) : [], principal);
    case "audit.list":
      return store.listAudit(typeof args.limit === "number" ? args.limit : 50);
    case "diagnostics":
      return store.health();
    case "connect.apps.list":
      return getConnectStore().listCatalog({
        query: str("query") || undefined,
        category: str("category") || undefined,
        providerKind: str("providerKind") || undefined,
        limit: typeof args.limit === "number" ? args.limit : 40,
      });
    case "connect.accounts.list": {
      const cStore = getConnectStore();
      const policy = await cStore.getPolicy();
      const accts = await cStore.listAccounts(str("appSlug") || undefined);
      const pid = str("projectId") || undefined;
      return accts.filter((a) =>
        isAccountAuthorizedForPrincipal(a, principal, {
          autoShareWithAssistants: policy.autoShareWithAssistants,
          projectId: pid,
        }).allowed,
      );
    }
    case "connect.tools.search":
      return connectDiscoverTools(getConnectStore(), principal, {
        query: str("query") || undefined,
        appSlug: str("appSlug") || undefined,
        category: str("category") || undefined,
        access: (str("access") as "read" | "write" | "destructive") || undefined,
        projectId: str("projectId") || undefined,
        limit: typeof args.limit === "number" ? args.limit : 30,
      });
    case "connect.tools.schema":
      return connectGetToolSchema(getConnectStore(), principal, str("actionId"));
    case "connect.tools.execute":
      return connectExecuteAction(getConnectStore(), principal, {
        actionId: str("actionId"),
        args: (args.args && typeof args.args === "object" ? args.args : {}) as Record<string, unknown>,
        accountId: str("accountId") || undefined,
        projectId: str("projectId") || undefined,
        idempotencyKey: str("idempotencyKey") || undefined,
        confirmDestructive: args.confirmDestructive === true,
      });
    case "connect.tools.batch": {
      const calls = Array.isArray(args.calls) ? (args.calls as Array<Record<string, unknown>>).slice(0, 5) : [];
      const results = [];
      for (const c of calls) {
        results.push(
          await connectExecuteAction(getConnectStore(), principal, {
            actionId: String(c.actionId ?? ""),
            args: (c.args && typeof c.args === "object" ? c.args : {}) as Record<string, unknown>,
            accountId: typeof c.accountId === "string" ? c.accountId : undefined,
            projectId: typeof c.projectId === "string" ? c.projectId : undefined,
            idempotencyKey: typeof c.idempotencyKey === "string" ? c.idempotencyKey : undefined,
            confirmDestructive: c.confirmDestructive === true,
          }),
        );
      }
      return { count: results.length, results };
    }
    case "connect.health": {
      const cStore = getConnectStore();
      const [providers, accounts, policy] = await Promise.all([
        cStore.listProviders(),
        cStore.listAccounts(),
        cStore.getPolicy(),
      ]);
      return {
        mode: cStore.mode,
        providers,
        connectedAccounts: accounts.filter((a) => a.status === "connected" && a.enabled).length,
        totalAccounts: accounts.length,
        policy,
      };
    }
    case "connect.project.bindings":
      return getConnectStore().listProjectBindings(str("projectId") || undefined);
    case "connect.activity": {
      const cStore = getConnectStore();
      const limit = typeof args.limit === "number" ? args.limit : 30;
      const [executions, webhooks] = await Promise.all([
        cStore.listExecutions(limit),
        cStore.listWebhooks(limit),
      ]);
      return { executions, webhooks };
    }
    case "connect.policy.get":
      return getConnectStore().getPolicy();
    case "agent.self": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id) ?? (principal.role !== "owner" ? await aStore.getAgent(principal.id) : null);
      const [tasks, messages, handoffs, rules] = await Promise.all([
        store.listTasks(undefined, principal),
        agent ? aStore.listMessages({ agentId: agent.id, limit: 20 }) : aStore.listMessages({ limit: 20 }),
        store.listHandoffs(undefined, principal),
        store.listIntelligence({ kind: "rule" }, principal),
      ]);
      if (agent?.connectionState === "registered" && principal.role === "assistant") {
        await aStore.recordIdentityContact(agent.id);
      }
      const matchIds = new Set([principal.id, agent?.id].filter((x): x is string => Boolean(x)));
      return {
        identity: agent
          ? {
              id: agent.id,
              name: agent.name,
              provider: agent.providerName,
              platform: agent.platformLabel,
              role: agent.role,
              permissionProfile: agent.permissionProfile,
              scopes: agent.scopes,
              allowedProjectIds: agent.allowedProjectIds,
              capabilities: agent.capabilityProfile,
            }
          : { id: principal.id, name: principal.name, role: principal.role, scopes: principal.scopes },
        assignedTasks: tasks.filter((t) => (t.assignedAssistantId && matchIds.has(t.assignedAssistantId)) || (t.claim?.assistantId && matchIds.has(t.claim.assistantId))).slice(0, 25),
        messages,
        pendingHandoffs: handoffs.filter((h) => !h.targetAssistant || matchIds.has(h.targetAssistant)).slice(0, 10),
        effectiveRules: rules.slice(0, 15).map((r) => ({ id: r.id, title: r.title, precedence: r.precedence, summary: r.summary })),
        instructions: AUTONOMOUS_AGENT_INSTRUCTIONS,
      };
    }
    case "agent.list": {
      const peers = await getAgentsStore().listAgents({
        providerId: str("providerId") || undefined,
        role: str("role") || undefined,
      });
      return peers.map((a) => ({
        id: a.id,
        name: a.name,
        providerName: a.providerName,
        platformLabel: a.platformLabel,
        role: a.role,
        connectionState: a.connectionState,
        authState: a.authState,
        lastActivityAt: a.lastActivityAt,
        currentTaskId: a.currentTaskId,
      }));
    }
    case "agent.heartbeat": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id);
      if (!agent) throw new WorkspaceError("NOT_FOUND", "No persistent autonomous agent identity linked to this credential", 404);
      return aStore.recordHeartbeat(agent.id, {
        status: (str("status") as "running" | "waiting" | "completed" | "failed" | "suspended") || undefined,
        taskId: str("taskId") || undefined,
        projectId: str("projectId") || undefined,
        summary: str("summary") || undefined,
        modelName: str("modelName") || undefined,
        executionId: str("executionId") || undefined,
        checkpointId: str("checkpointId") || undefined,
      });
    }
    case "agent.memory.list": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id);
      if (!agent) throw new WorkspaceError("NOT_FOUND", "No autonomous agent linked to this credential", 404);
      return aStore.listPrivateMemories(agent.id);
    }
    case "agent.memory.write": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id);
      if (!agent) throw new WorkspaceError("NOT_FOUND", "No autonomous agent linked to this credential", 404);
      return aStore.createPrivateMemory(agent.id, {
        title: str("title"),
        content: str("content"),
        projectId: str("projectId") || null,
        category: str("category") || "working_note",
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
      });
    }
    case "agent.memory.promote": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id);
      if (!agent) throw new WorkspaceError("NOT_FOUND", "No autonomous agent linked to this credential", 404);
      const list = await aStore.listPrivateMemories(agent.id);
      const mem = list.find((m) => m.id === str("memoryId"));
      if (!mem) throw new WorkspaceError("NOT_FOUND", "Private memory not found", 404);
      const kind = (["memory", "lesson", "mistake", "solution", "domain", "software", "decision"].includes(str("kind"))
        ? str("kind")
        : "memory") as IntelligenceKind;
      const intel = await store.createIntelligence(
        {
          kind,
          scope: mem.projectId ? "project" : "global",
          projectId: mem.projectId,
          title: mem.title,
          content: mem.content,
          tags: [...mem.tags, "agent-proposal", agent.platformId],
          provenance: `agent:${agent.id}:${agent.platformId}`,
          verification: "unverified",
        },
        principal,
      );
      await aStore.markMemoryPromoted(mem.id, intel.id);
      return { promoted: true, intelligence: intel };
    }
    case "agent.message.list": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id);
      return aStore.listMessages({
        agentId: agent?.id,
        projectId: str("projectId") || undefined,
        limit: typeof args.limit === "number" ? args.limit : 50,
      });
    }
    case "agent.message.send": {
      const aStore = getAgentsStore();
      const fromAgent = await aStore.getAgentByAssistantId(principal.id);
      return aStore.sendMessage({
        fromAgentId: fromAgent?.id ?? null,
        fromName: fromAgent?.name ?? principal.name,
        toAgentId: str("toAgentId") || null,
        projectId: str("projectId") || null,
        taskId: str("taskId") || null,
        handoffId: str("handoffId") || null,
        kind: (str("kind") as "message" | "collaboration" | "review_request" | "delegation" | "handoff" | "blocker" | "finding") || "message",
        subject: str("subject") || "",
        body: str("body"),
      });
    }
    case "agent.knowledge.propose": {
      const aStore = getAgentsStore();
      const agent = await aStore.getAgentByAssistantId(principal.id);
      const classification = str("classification") || "observation";
      const kind = (["memory", "lesson", "mistake", "solution", "domain", "software", "decision"].includes(str("kind"))
        ? str("kind")
        : classification === "mistake"
          ? "mistake"
          : classification === "solution"
            ? "solution"
            : "domain") as IntelligenceKind;
      const tags = [
        ...(Array.isArray(args.tags) ? args.tags.map(String) : []),
        `classification:${classification}`,
        "agent-proposal",
        ...(agent ? [agent.platformId] : []),
      ];
      // Strict collective-learning integrity: agent proposals ALWAYS start unverified with provenance.
      const intel = await store.createIntelligence(
        {
          kind,
          scope: str("projectId") ? "project" : "global",
          projectId: str("projectId") || null,
          title: str("title"),
          content: str("content"),
          tags,
          provenance: agent ? `agent:${agent.id}:${agent.platformId}` : `principal:${principal.id}`,
          verification: "unverified",
        },
        principal,
      );
      if (agent) {
        await aStore.recordActivity({
          agentId: agent.id,
          eventType: "knowledge",
          action: "agent.knowledge.propose",
          resourceType: "intelligence",
          resourceId: intel.id,
          projectId: intel.projectId,
          outcome: "ok",
          detail: `Proposed ${classification}: ${intel.title}`,
        });
      }
      return intel;
    }
    case "agent.task.delegate": {
      const aStore = getAgentsStore();
      const target = await aStore.getAgent(str("targetAgentId"));
      if (!target) throw new WorkspaceError("NOT_FOUND", "Target agent not found", 404);
      const task = await store.updateTask(
        str("taskId"),
        { assignedAssistantId: target.assistantId ?? target.id },
        principal,
      );
      const fromAgent = await aStore.getAgentByAssistantId(principal.id);
      const message = await aStore.sendMessage({
        fromAgentId: fromAgent?.id ?? null,
        fromName: fromAgent?.name ?? principal.name,
        toAgentId: target.id,
        projectId: task.projectId,
        taskId: task.id,
        kind: "delegation",
        subject: `Task delegated: ${task.key} ${task.title}`,
        body: str("note"),
      });
      return { task, message, note: "Target agent can retrieve this queued delegation on its next run (no remote push activation assumed)." };
    }
    case "agent.resources.classify": {
      const projectId = str("projectId") || undefined;
      const [projects, tasks, docs, intel, artifacts] = await Promise.all([
        store.listProjects(principal),
        store.listTasks({ projectId }, principal),
        store.listDocs({ projectId }, principal),
        store.listIntelligence({ projectId }, principal),
        store.listArtifacts(projectId, principal),
      ]);
      const localArtifacts = artifacts.filter((a) => a.location === "local");
      const cloudArtifacts = artifacts.filter((a) => a.location !== "local");
      return {
        desktopRequired: false,
        cloud: {
          available: true,
          counts: { docs: docs.length, intelligence: intel.length, artifacts: cloudArtifacts.length },
        },
        synced: {
          available: true,
          counts: { projects: projects.length, tasks: tasks.length },
        },
        localOnly: {
          available: false,
          reason: "Local-only files require the user's Desktop runtime online; never fabricated by UNRIFT Cloud.",
          counts: { artifacts: localArtifacts.length },
          items: localArtifacts.slice(0, 20).map((a) => ({ id: a.id, name: a.name, path: a.pathOrUrl })),
        },
      };
    }
    default:
      throw new WorkspaceError("NOT_FOUND", `Unknown gateway operation: ${op}`, 404);
  }
}
