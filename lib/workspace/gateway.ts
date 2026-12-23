import type { WorkspaceStore } from "./store";
import type { Principal, TaskStatus } from "./types";
import { WorkspaceError } from "./types";

export interface GatewayCapability {
  op: string;
  category: "projects" | "tasks" | "continuity" | "knowledge" | "channels" | "system";
  scope: string;
  summary: string;
  inputHint: string;
}

export const GATEWAY_CAPABILITIES: GatewayCapability[] = [
  { op: "project.list", category: "projects", scope: "project:read", summary: "List authorized projects", inputHint: "{ includeArchived?: boolean }" },
  { op: "project.create", category: "projects", scope: "project:write", summary: "Create a project with dedicated channel", inputHint: "{ name, description?, objective?, requirements? }" },
  { op: "project.context", category: "continuity", scope: "project:read", summary: "Retrieve compact project continuation context bundle", inputHint: "{ projectId }" },
  { op: "task.list", category: "tasks", scope: "project:read", summary: "List tasks filtered by project, status, priority, or search", inputHint: "{ projectId?, status?, search? }" },
  { op: "task.create", category: "tasks", scope: "project:write", summary: "Create a task with acceptance criteria", inputHint: "{ projectId, title, description?, priority?, acceptanceCriteria? }" },
  { op: "task.claim", category: "tasks", scope: "task:claim", summary: "Acquire an exclusive lease to work on a task", inputHint: "{ taskId, assistantId, assistantName, leaseMs? }" },
  { op: "task.update", category: "tasks", scope: "project:write", summary: "Update task state (validates lease token & version)", inputHint: "{ taskId, status?, leaseToken?, expectedVersion? }" },
  { op: "task.evidence", category: "tasks", scope: "project:write", summary: "Record passing/failing verification evidence on a task", inputHint: "{ taskId, summary, commands?, passed }" },
  { op: "checkpoint.create", category: "continuity", scope: "project:write", summary: "Save a project checkpoint snapshot", inputHint: "{ projectId, label, summary, commitSha?, branch?, verificationPassed? }" },
  { op: "handoff.create", category: "continuity", scope: "project:write", summary: "Create a structured cross-assistant handoff record", inputHint: "{ projectId, sourceAssistant, currentState, completedActions, nextSteps, ... }" },
  { op: "handoff.latest", category: "continuity", scope: "project:read", summary: "Fetch the latest handoff(s) for a project", inputHint: "{ projectId }" },
  { op: "knowledge.search", category: "knowledge", scope: "knowledge:read", summary: "Search docs, memories, rules, skills, decisions, and handoffs", inputHint: "{ query, projectId?, types?, limit? }" },
  { op: "knowledge.contribute", category: "knowledge", scope: "knowledge:write", summary: "Save verified intelligence (memory/lesson/mistake/solution/decision/rule/skill)", inputHint: "{ kind, title, content, scope?, projectId?, verification?, preventionFix? }" },
  { op: "knowledge.supersede", category: "knowledge", scope: "knowledge:write", summary: "Correct and supersede an existing intelligence record", inputHint: "{ priorId, content, title?, verification? }" },
  { op: "rules.list", category: "knowledge", scope: "knowledge:read", summary: "List active rules for global or project scope", inputHint: "{ projectId? }" },
  { op: "skills.list", category: "knowledge", scope: "knowledge:read", summary: "List verified reusable skills", inputHint: "{ projectId? }" },
  { op: "channel.list", category: "channels", scope: "channel:read", summary: "List accessible channels", inputHint: "{}" },
  { op: "channel.post", category: "channels", scope: "channel:write", summary: "Post a structured message to a channel (supports clientEventId dedup)", inputHint: "{ channelId, body, kind?, clientEventId?, threadRootId? }" },
  { op: "channel.messages", category: "channels", scope: "channel:read", summary: "Read messages in a channel", inputHint: "{ channelId }" },
  { op: "approval.request", category: "system", scope: "project:write", summary: "Request human approval for a consequential action", inputHint: "{ title, rationale, action, riskLevel?, projectId? }" },
  { op: "artifact.register", category: "projects", scope: "project:write", summary: "Register a file, build artifact, or repository reference", inputHint: "{ projectId, name, location, pathOrUrl, checksum?, branch?, commitSha? }" },
  { op: "diagnostics", category: "system", scope: "project:read", summary: "Inspect workspace store health, sync cursor, and counts", inputHint: "{}" },
];

export function gatewaySearch(query = "", category?: string): GatewayCapability[] {
  const q = query.trim().toLowerCase();
  return GATEWAY_CAPABILITIES.filter((cap) => {
    if (category && cap.category !== category) return false;
    if (!q) return true;
    return `${cap.op} ${cap.category} ${cap.summary} ${cap.inputHint}`.toLowerCase().includes(q);
  });
}

export async function gatewayExecute(
  store: WorkspaceStore,
  op: string,
  args: Record<string, unknown>,
  principal: Principal,
): Promise<unknown> {
  const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  const arr = (k: string) => (Array.isArray(args[k]) ? (args[k] as unknown[]).map(String) : []);

  switch (op) {
    case "project.list":
      return store.listProjects(principal, Boolean(args.includeArchived));
    case "project.create":
      return store.createProject(
        {
          name: str("name"),
          description: str("description"),
          objective: str("objective"),
          requirements: arr("requirements"),
          specifications: str("specifications"),
        },
        principal,
      );
    case "project.context":
      return store.buildProjectContext(str("projectId"), principal);
    case "task.list":
      return store.listTasks(
        {
          projectId: str("projectId") || undefined,
          status: (str("status") as TaskStatus) || undefined,
          search: str("search") || undefined,
        },
        principal,
      );
    case "task.create":
      return store.createTask(
        {
          projectId: str("projectId"),
          title: str("title"),
          description: str("description"),
          acceptanceCriteria: arr("acceptanceCriteria"),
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
    case "task.update":
      return store.updateTask(
        str("taskId"),
        {
          status: (str("status") as TaskStatus) || undefined,
          title: str("title") || undefined,
          description: typeof args.description === "string" ? args.description : undefined,
          blockerReason: typeof args.blockerReason === "string" ? args.blockerReason : undefined,
          leaseToken: typeof args.leaseToken === "string" ? args.leaseToken : undefined,
          expectedVersion: typeof args.expectedVersion === "number" ? args.expectedVersion : undefined,
        },
        principal,
      );
    case "task.evidence":
      return store.addTaskEvidence(
        str("taskId"),
        {
          summary: str("summary"),
          commands: arr("commands"),
          passed: Boolean(args.passed),
          artifactIds: arr("artifactIds"),
        },
        principal,
      );
    case "checkpoint.create":
      return store.createCheckpoint(
        {
          projectId: str("projectId"),
          label: str("label"),
          summary: str("summary"),
          commitSha: str("commitSha") || null,
          branch: str("branch") || null,
          verificationPassed: Boolean(args.verificationPassed),
        },
        principal,
      );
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
    case "handoff.latest":
      return store.listHandoffs(str("projectId") || undefined, principal);
    case "knowledge.search":
      return store.search(
        str("query"),
        {
          projectId: str("projectId") || undefined,
          types: arr("types"),
          limit: typeof args.limit === "number" ? args.limit : 20,
        },
        principal,
      );
    case "knowledge.contribute":
      return store.createIntelligence(
        {
          kind: (str("kind") || "memory") as never,
          title: str("title"),
          content: str("content"),
          summary: str("summary") || undefined,
          scope: str("scope") === "project" ? "project" : "global",
          projectId: str("projectId") || null,
          tags: arr("tags"),
          verification: str("verification") === "verified" ? "verified" : "unverified",
          preventionFix: str("preventionFix") || null,
          rootCause: str("rootCause") || null,
          errorSignature: str("errorSignature") || null,
        },
        principal,
      );
    case "knowledge.supersede":
      return store.supersedeIntelligence(
        str("priorId"),
        {
          title: str("title") || undefined,
          content: str("content"),
          summary: str("summary") || undefined,
          verification: "verified",
          preventionFix: str("preventionFix") || undefined,
        },
        principal,
      );
    case "rules.list":
      return store.listIntelligence({ kind: "rule", projectId: str("projectId") || undefined }, principal);
    case "skills.list":
      return store.listIntelligence({ kind: "skill", projectId: str("projectId") || undefined }, principal);
    case "channel.list":
      return store.listChannels(principal);
    case "channel.post":
      return store.postMessage(
        {
          channelId: str("channelId"),
          body: str("body"),
          kind: (str("kind") as never) || "message",
          threadRootId: str("threadRootId") || null,
          clientEventId: str("clientEventId") || null,
        },
        principal,
      );
    case "channel.messages":
      return store.listMessages(str("channelId"), principal);
    case "approval.request":
      return store.createApproval(
        {
          projectId: str("projectId") || null,
          title: str("title"),
          rationale: str("rationale"),
          action: str("action"),
          riskLevel: (str("riskLevel") as never) || "medium",
        },
        principal,
      );
    case "artifact.register":
      return store.registerArtifact(
        {
          projectId: str("projectId"),
          name: str("name"),
          location: (str("location") as never) || "git",
          pathOrUrl: str("pathOrUrl"),
          checksum: str("checksum") || null,
          branch: str("branch") || null,
          commitSha: str("commitSha") || null,
        },
        principal,
      );
    case "diagnostics":
      return store.health();
    default:
      throw new WorkspaceError("NOT_FOUND", `Unknown gateway operation: ${op}`, 404);
  }
}
