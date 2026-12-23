import type { AgentPlatformId } from "./types";

/** Host-specific setup guidance only. Permissions are always determined by the canonical connection grant. */
export const AGENT_CONNECTOR_SETUP: Record<AgentPlatformId, { label: string; preferred: "invitation" | "api-key"; instruction: string }> = {
  "chatgpt-dots": { label: "Agent enrollment / HTTPS API", preferred: "invitation", instruction: "Ask your Dot to enroll using its available HTTPS execution capability. If the host requires a configured connector, use the API key option and supported OpenAPI or Remote MCP configuration." },
  "muse": { label: "Custom Connector / API key", preferred: "api-key", instruction: "Ask Muse to add a UNRIFT Custom Connector. Use the secure credentials dialog to enter the API key, never the chat prompt. Use Streamable HTTP MCP where supported, or the HTTPS gateway." },
  "gemini-agent": { label: "Remote MCP / ADK API", preferred: "invitation", instruction: "Use a Gemini CLI or ADK runtime with Remote MCP and the agent's own Bearer credential, or use the HTTPS API. Consumer web availability varies." },
  "claude-agent": { label: "Remote MCP / Agent SDK", preferred: "invitation", instruction: "Use an MCP-capable Claude Agent SDK or Claude Code host with the agent's own Bearer credential, or use HTTPS API. Interactive OAuth may identify a separate connection rather than this agent." },
  "grok-agent": { label: "HTTPS API / compatible MCP runner", preferred: "invitation", instruction: "Use an HTTP-capable Grok agent runtime or an MCP-capable runner. Consumer chat access depends on its supported connectors." },
  "custom-agent": { label: "HTTPS API / Remote MCP", preferred: "invitation", instruction: "Use your runtime's HTTP client or Streamable HTTP MCP with a dedicated Bearer credential." },
};

export function connectorSetupPrompt(platformId: AgentPlatformId, baseUrl: string, agentId: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return [
    "Connect my existing UNRIFT agent identity using your supported Custom Connector / API integration.",
    AGENT_CONNECTOR_SETUP[platformId].instruction,
    "Connector name: UNRIFT",
    "Remote MCP (Streamable HTTP): " + base + "/api/mcp",
    "OpenAPI schema: " + base + "/api/gateway/openapi.json",
    "REST discovery: GET " + base + "/api/gateway/search",
    "REST execution: POST " + base + "/api/gateway/execute",
    "Authentication: Authorization: Bearer <API key from secure credentials store>. Do not paste credentials in chat, URLs, logs or source files.",
    'Verify using MCP unrift_agent_bootstrap or REST {"op":"agent.self","args":{}}. Check that returned identity.id is ' + agentId + '.',
    "Discover allowed operations with unrift_search / REST discovery, get their schemas, then use the same gateway for projects, tasks, memory, knowledge and handoffs. Respect the granted scope and provider approval controls.",
    "If the host cannot use either authenticated transport, report that limitation rather than registering another identity.",
  ].join("\n");
}
