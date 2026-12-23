import type { PermissionProfile } from "@/lib/workspace/types";

export const PROTECTED_SCOPES = new Set([
  "account:admin",
  "connections:admin",
  "permissions:grant",
  "rules:activate_hard",
  "secrets:read",
]);

export const ALL_WORKSPACE_SCOPES: { id: string; group: string; label: string }[] = [
  { id: "project:read", group: "Projects", label: "Read & discover projects" },
  { id: "project:write", group: "Projects", label: "Create, edit & archive projects" },
  { id: "project:delete", group: "Projects", label: "Delete projects (restricted)" },
  { id: "task:read", group: "Tasks", label: "Read tasks & roadmaps" },
  { id: "task:write", group: "Tasks", label: "Create & update tasks" },
  { id: "task:claim", group: "Tasks", label: "Claim & renew task leases" },
  { id: "knowledge:read", group: "Knowledge", label: "Read docs & search workspace" },
  { id: "knowledge:write", group: "Knowledge", label: "Create & update docs / propose learning" },
  { id: "memory:read", group: "Intelligence", label: "Read memory, software & domain intel" },
  { id: "memory:write", group: "Intelligence", label: "Contribute memories, lessons & mistakes" },
  { id: "rules:read", group: "Intelligence", label: "Read effective rules" },
  { id: "rules:propose", group: "Intelligence", label: "Propose rules (activation requires owner)" },
  { id: "skills:read", group: "Intelligence", label: "Read verified skills" },
  { id: "databases:read", group: "Databases", label: "Query structured databases" },
  { id: "databases:write", group: "Databases", label: "Create databases & records" },
  { id: "channels:read", group: "Communication", label: "Read channels & threads" },
  { id: "channels:write", group: "Communication", label: "Post messages, reports & promotions" },
  { id: "continuity:read", group: "Continuity", label: "Retrieve checkpoints & handoffs" },
  { id: "continuity:write", group: "Continuity", label: "Create checkpoints & handoffs" },
  { id: "files:read", group: "Files", label: "List artifacts & repo references" },
  { id: "files:write", group: "Files", label: "Register artifacts & file references" },
  { id: "automations:read", group: "Automations", label: "List automations & approvals" },
  { id: "automations:execute", group: "Automations", label: "Create automations & request approvals" },
  { id: "analytics:read", group: "Insights", label: "Read project & AI analytics" },
  { id: "sync:read", group: "Sync", label: "Read sync cursor & audit trail" },
  { id: "sync:write", group: "Sync", label: "Push incremental sync updates" },
  { id: "agent:read", group: "Agents", label: "Inspect own agent profile, tasks & peers" },
  { id: "agent:write", group: "Agents", label: "Send heartbeats & update execution instances" },
  { id: "agent:memory", group: "Agents", label: "Read/write private agent working memory" },
  { id: "agent:communicate", group: "Agents", label: "Send agent-to-agent messages & handoffs" },
  { id: "agent:delegate", group: "Agents", label: "Delegate authorized tasks to peer agents" },
  { id: "integrations:read", group: "System", label: "Inspect capabilities & health" },
  { id: "integrations:execute", group: "System", label: "Execute authorized connected app actions" },
];

export const READONLY_SCOPES = ALL_WORKSPACE_SCOPES.filter((s) => s.id.endsWith(":read")).map(
  (s) => s.id,
);

export const COLLABORATOR_SCOPES = [
  "project:read",
  "task:read",
  "task:write",
  "task:claim",
  "knowledge:read",
  "knowledge:write",
  "memory:read",
  "memory:write",
  "rules:read",
  "rules:propose",
  "skills:read",
  "databases:read",
  "databases:write",
  "channels:read",
  "channels:write",
  "continuity:read",
  "continuity:write",
  "files:read",
  "files:write",
  "automations:read",
  "analytics:read",
  "agent:read",
  "agent:write",
  "agent:memory",
  "agent:communicate",
  "agent:delegate",
  "integrations:read",
];

/** Full Workspace Access grants all ordinary workspace operations — never protected owner/admin scopes. */
export const FULL_WORKSPACE_SCOPES = ALL_WORKSPACE_SCOPES.filter(
  (s) => s.id !== "project:delete",
).map((s) => s.id);

export function scopesForProfile(profile: PermissionProfile, customScopes?: string[]): string[] {
  if (profile === "readonly") return [...READONLY_SCOPES];
  if (profile === "collaborator") return [...COLLABORATOR_SCOPES];
  if (profile === "full_workspace") return [...FULL_WORKSPACE_SCOPES];
  const validIds = new Set(ALL_WORKSPACE_SCOPES.map((s) => s.id));
  return Array.from(
    new Set(
      (customScopes ?? []).filter((s) => validIds.has(s) && !PROTECTED_SCOPES.has(s)),
    ),
  );
}

/** Rejects any attempt by an AI or caller to attach protected admin scopes. */
export function stripProtectedScopes(scopes: string[]): string[] {
  return scopes.filter((s) => !PROTECTED_SCOPES.has(s));
}
