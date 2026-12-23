import type { AgentCapabilities, AgentPlatformDescriptor, AgentPlatformId } from "./types";

/**
 * Honest, verified provider compatibility matrix for autonomous agent platforms.
 * Capabilities not publicly guaranteed by the upstream platform are explicitly marked `false`
 * so UNRIFT Cloud never simulates or misrepresents support.
 */
export const AGENT_PLATFORMS: AgentPlatformDescriptor[] = [
  {
    id: "chatgpt-dots",
    label: "ChatGPT Dots",
    providerId: "openai",
    providerName: "OpenAI",
    logoSlug: "openai",
    supportLevel: "partial",
    summary: "Persistent OpenAI ChatGPT Dot worker operating via authenticated OpenAPI Actions or compatible MCP connectors.",
    protocolNote: "Connect using OpenAPI 3.1 Actions (/api/gateway/openapi.json) with Bearer agent token, or Streamable HTTP MCP where plan-enabled.",
    limitationNote: "UNRIFT cannot remotely wake or trigger a ChatGPT Dot without an OpenAI-supported trigger; Dots pull assigned tasks and handoffs on execution. Consumer sandboxes do not accept external browser session cookies.",
    preferredMethods: ["api", "oauth", "remote-mcp"],
    defaultCapabilities: {
      remoteMcp: false,
      authenticatedApi: true,
      persistentCredentials: true,
      browserAccess: false,
      backgroundExecution: false,
      scheduledExecution: false,
      remoteActivation: false,
      taskRetrieval: true,
      agentMetadata: false,
      eventReporting: true,
      bidirectionalCommunication: true,
    },
  },
  {
    id: "muse",
    label: "Muse Agent",
    providerId: "muse",
    providerName: "Muse",
    logoSlug: "muse",
    supportLevel: "partial",
    summary: "Autonomous research, strategy, or synthesis worker connected via UNRIFT Cloud HTTPS API or custom MCP bridge.",
    protocolNote: "Use REST Gateway (/api/gateway/search and /api/gateway/execute) with a scoped Bearer agent token.",
    limitationNote: "Muse does not publish a universal remote-activation webhook or standard browser-session handoff; UNRIFT coordinates work via persistent task queues and structured handoffs.",
    preferredMethods: ["api", "remote-mcp"],
    defaultCapabilities: {
      remoteMcp: false,
      authenticatedApi: true,
      persistentCredentials: true,
      browserAccess: false,
      backgroundExecution: false,
      scheduledExecution: false,
      remoteActivation: false,
      taskRetrieval: true,
      agentMetadata: false,
      eventReporting: true,
      bidirectionalCommunication: true,
    },
  },
  {
    id: "gemini-agent",
    label: "Gemini Autonomous Agent",
    providerId: "google",
    providerName: "Google",
    logoSlug: "google",
    supportLevel: "verified",
    summary: "Google Gemini ADK, Vertex, or Gemini CLI autonomous agent connected via Remote MCP Streamable HTTP or REST API.",
    protocolNote: "Mount /api/mcp over Streamable HTTP with Bearer authorization, or call /api/gateway/execute directly from ADK / Cloud Run workers.",
    limitationNote: "Consumer Gemini Web does not mount arbitrary external MCP servers or accept injected browser cookies; use Gemini CLI, ADK, or API runtimes for full autonomous operation.",
    preferredMethods: ["remote-mcp", "api"],
    defaultCapabilities: {
      remoteMcp: true,
      authenticatedApi: true,
      persistentCredentials: true,
      browserAccess: false,
      backgroundExecution: true,
      scheduledExecution: false,
      remoteActivation: false,
      taskRetrieval: true,
      agentMetadata: false,
      eventReporting: true,
      bidirectionalCommunication: true,
    },
  },
  {
    id: "grok-agent",
    label: "Grok Autonomous Agent",
    providerId: "xai",
    providerName: "xAI",
    logoSlug: "xai",
    supportLevel: "partial",
    summary: "xAI Grok research and social-trend agent operating via authenticated REST Gateway or MCP-enabled runner.",
    protocolNote: "Authenticate via Bearer agent token against /api/gateway/execute and /api/gateway/openapi.json (or /api/mcp on MCP-enabled tool runners).",
    limitationNote: "No public remote-activation API or third-party browser cookie injection is supported by consumer Grok interfaces; Grok workers retrieve queued tasks on each run.",
    preferredMethods: ["api", "remote-mcp"],
    defaultCapabilities: {
      remoteMcp: false,
      authenticatedApi: true,
      persistentCredentials: true,
      browserAccess: false,
      backgroundExecution: false,
      scheduledExecution: false,
      remoteActivation: false,
      taskRetrieval: true,
      agentMetadata: false,
      eventReporting: true,
      bidirectionalCommunication: true,
    },
  },
  {
    id: "claude-agent",
    label: "Claude Agent",
    providerId: "anthropic",
    providerName: "Anthropic",
    logoSlug: "anthropic",
    supportLevel: "verified",
    summary: "Anthropic Claude Agent SDK, Claude Code, or Custom Connector autonomous worker with full Streamable HTTP MCP and OAuth 2.1 support.",
    protocolNote: "Supports Remote MCP (/api/mcp) with OAuth 2.1 PKCE discovery or persistent Bearer token, plus POST /api/agents/browser-session for browser-capable runners.",
    limitationNote: "Direct remote activation depends on the user's own scheduler/runner; UNRIFT persists task queues, leases, and handoffs between runs.",
    preferredMethods: ["remote-mcp", "oauth", "api"],
    defaultCapabilities: {
      remoteMcp: true,
      authenticatedApi: true,
      persistentCredentials: true,
      browserAccess: true,
      backgroundExecution: true,
      scheduledExecution: false,
      remoteActivation: false,
      taskRetrieval: true,
      agentMetadata: false,
      eventReporting: true,
      bidirectionalCommunication: true,
    },
  },
  {
    id: "custom-agent",
    label: "Custom Autonomous Agent",
    providerId: "custom",
    providerName: "Custom",
    logoSlug: "docker",
    supportLevel: "verified",
    summary: "Any vendor-neutral autonomous worker written in Rust, Python, TypeScript, Go, or workflow engines.",
    protocolNote: "Supports Streamable HTTP MCP (/api/mcp), REST Gateway (/api/gateway/*), OpenAPI 3.1, token refresh (/api/oauth/token), and short-lived browser session exchange (/api/agents/browser-session).",
    limitationNote: "Remote activation requires the agent operator to poll or expose a separately authorized trigger; UNRIFT never claims unsupported wake-up support.",
    preferredMethods: ["remote-mcp", "api", "oauth"],
    defaultCapabilities: {
      remoteMcp: true,
      authenticatedApi: true,
      persistentCredentials: true,
      browserAccess: true,
      backgroundExecution: true,
      scheduledExecution: true,
      remoteActivation: false,
      taskRetrieval: true,
      agentMetadata: true,
      eventReporting: true,
      bidirectionalCommunication: true,
    },
  },
];

export const CAPABILITY_LABELS: Array<{ key: keyof AgentCapabilities; label: string; description: string }> = [
  { key: "remoteMcp", label: "Remote MCP", description: "Streamable HTTP MCP endpoint (/api/mcp)" },
  { key: "authenticatedApi", label: "Authenticated API", description: "REST Gateway & OpenAPI 3.1 (/api/gateway/*)" },
  { key: "persistentCredentials", label: "Persistent Credentials", description: "Scoped Bearer + refresh token renewal" },
  { key: "browserAccess", label: "Browser Session", description: "POST /api/agents/browser-session cookie exchange" },
  { key: "backgroundExecution", label: "Background Execution", description: "Headless worker execution without Desktop open" },
  { key: "scheduledExecution", label: "Scheduled Execution", description: "Cron or recurring autonomous run support" },
  { key: "remoteActivation", label: "Remote Activation", description: "Direct push wake-up from UNRIFT Cloud" },
  { key: "taskRetrieval", label: "Task Retrieval", description: "Claim, checkpoint, and complete queued tasks" },
  { key: "agentMetadata", label: "Agent Metadata", description: "Reports model/runtime version via heartbeat" },
  { key: "eventReporting", label: "Event Reporting", description: "Records real activity, heartbeats, and findings" },
  { key: "bidirectionalCommunication", label: "Agent Messaging", description: "Direct messages, delegations, and handoffs" },
];

export const AUTONOMOUS_AGENT_INSTRUCTIONS = [
  "You are operating as a persistent autonomous digital employee inside UNRIFT Cloud.",
  "1. Start every execution by calling unrift_agent_bootstrap (or POST /api/gateway/execute { op: 'agent.self' }) to verify your permanent Agent ID, authorized scopes, assigned projects, open tasks, unread messages, and pending handoffs.",
  "2. Respect resource locality: 'cloud' and 'synced' resources are always available even when the user's Desktop is offline. 'local_only' resources require the user's Desktop runtime online — never fabricate local file contents.",
  "3. Claim a task before modifying work so concurrent agents do not duplicate or overwrite progress. Record checkpoints and send heartbeats on long-running work.",
  "4. Record temporary scratch notes in private agent working memory (agent.memory.write). Promote reusable discoveries to shared intelligence as unverified proposals with clear provenance (agent.knowledge.propose / agent.memory.promote).",
  "5. Never attempt to impersonate the workspace owner, bypass server-side scopes, or store reusable credentials in URLs.",
].join("\n");

export function getAgentPlatform(id: string): AgentPlatformDescriptor {
  return (
    AGENT_PLATFORMS.find((p) => p.id === id) ??
    AGENT_PLATFORMS[AGENT_PLATFORMS.length - 1]!
  );
}

export function normalizePlatformId(raw: string): AgentPlatformId {
  const s = raw.trim().toLowerCase();
  if (s === "chatgpt-dots" || s === "chatgpt_dots" || s === "dots") return "chatgpt-dots";
  if (s === "muse") return "muse";
  if (s === "gemini-agent" || s === "gemini_agent" || s === "gemini") return "gemini-agent";
  if (s === "grok-agent" || s === "grok_agent" || s === "grok") return "grok-agent";
  if (s === "claude-agent" || s === "claude_agent" || s === "claude") return "claude-agent";
  return "custom-agent";
}

export function buildAgentConnectionSnippet(opts: {
  baseUrl: string;
  platformId: AgentPlatformId;
  agentId: string;
  accessToken: string;
  refreshToken: string;
}) {
  const platform = getAgentPlatform(opts.platformId);
  const { baseUrl, agentId, accessToken, refreshToken } = opts;

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        [`unrift-agent-${agentId.slice(0, 10)}`]: {
          url: `${baseUrl}/api/mcp`,
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      },
    },
    null,
    2,
  );

  const apiSnippet = `# 1. Bootstrap Agent Identity & Assigned Work\ncurl -sS -X POST "${baseUrl}/api/gateway/execute" \\\n  -H "Authorization: Bearer ${accessToken}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"op":"agent.self","args":{}}'\n\n# 2. Refresh Token (without human login)\ncurl -sS -X POST "${baseUrl}/api/oauth/token" \\\n  -H "Content-Type: application/json" \\\n  -d '{"grant_type":"refresh_token","refresh_token":"${refreshToken}"}'`;

  const browserSnippet = `# Browser-capable runners: exchange Bearer token for a short-lived HttpOnly agent cookie\ncurl -sS -X POST "${baseUrl}/api/agents/browser-session" \\\n  -H "Authorization: Bearer ${accessToken}" \\\n  -c /tmp/unrift-agent.cookies\n# Then open ${baseUrl}/agents/${agentId} using that isolated agent cookie jar.`;

  return {
    platform,
    mcpUrl: `${baseUrl}/api/mcp`,
    openapiUrl: `${baseUrl}/api/gateway/openapi.json`,
    gatewayExecuteUrl: `${baseUrl}/api/gateway/execute`,
    tokenUrl: `${baseUrl}/api/oauth/token`,
    browserSessionUrl: `${baseUrl}/api/agents/browser-session`,
    mcpSnippet,
    apiSnippet,
    browserSnippet,
  };
}
