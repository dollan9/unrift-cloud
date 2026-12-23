import type { ConnectionCategory, ConnectionMethod } from "@/lib/workspace/types";

export interface HostTemplate {
  id: string;
  label: string;
  category: ConnectionCategory;
  supportedMethods: ConnectionMethod[];
  supportLevel: "verified_spec" | "partial" | "limited";
  note: string;
  buildConfig: (opts: { baseUrl: string; token: string; connectionName: string }) => {
    filename: string;
    language: string;
    content: string;
    instructions: string[];
  };
}

export const HOST_TEMPLATES: HostTemplate[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    category: "desktop",
    supportedMethods: ["remote-mcp", "cli"],
    supportLevel: "verified_spec",
    note: "Supports Remote MCP over Streamable HTTP with Bearer authorization.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "claude-mcp.sh",
      language: "bash",
      content: `claude mcp add --transport http unrift-cloud ${baseUrl}/api/mcp \\\n  --header "Authorization: Bearer ${token}"`,
      instructions: [
        "Run the command above once in your terminal.",
        "Claude Code stores the header in its MCP config and reconnects automatically.",
        "Call unrift_bootstrap or unrift_search to discover projects and capabilities.",
      ],
    }),
  },
  {
    id: "codex",
    label: "Codex",
    category: "desktop",
    supportedMethods: ["remote-mcp", "cli"],
    supportLevel: "verified_spec",
    note: "Supports HTTP MCP servers in config.toml using bearer_token_env_var.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "config.toml",
      language: "toml",
      content: `[mcp_servers.unrift_cloud]\nurl = "${baseUrl}/api/mcp"\nbearer_token_env_var = "UNRIFT_CLOUD_TOKEN"\n\n# Add to your shell profile once:\n# export UNRIFT_CLOUD_TOKEN="${token}"`,
      instructions: [
        "Export UNRIFT_CLOUD_TOKEN in your environment once.",
        "Append the snippet to ~/.codex/config.toml.",
        "Restart Codex to activate unrift_cloud tools.",
      ],
    }),
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    category: "desktop",
    supportedMethods: ["remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports Streamable HTTP MCP servers via ~/.gemini/settings.json.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "settings.json",
      language: "json",
      content: JSON.stringify(
        {
          mcpServers: {
            "unrift-cloud": {
              httpUrl: `${baseUrl}/api/mcp`,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
      instructions: [
        "Merge mcpServers into ~/.gemini/settings.json.",
        "Restart Gemini CLI — tools connect automatically without browser login.",
      ],
    }),
  },
  {
    id: "antigravity",
    label: "Antigravity",
    category: "desktop",
    supportedMethods: ["remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports Remote MCP Streamable HTTP in mcp_config.json.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "mcp_config.json",
      language: "json",
      content: JSON.stringify(
        {
          mcpServers: {
            "unrift-cloud": {
              url: `${baseUrl}/api/mcp`,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
      instructions: [
        "Add the entry under mcpServers in your Antigravity MCP config.",
        "Reload MCP servers and invoke unrift_health to verify.",
      ],
    }),
  },
  {
    id: "cursor",
    label: "Cursor",
    category: "desktop",
    supportedMethods: ["remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports HTTP MCP servers in ~/.cursor/mcp.json.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "mcp.json",
      language: "json",
      content: JSON.stringify(
        {
          mcpServers: {
            "unrift-cloud": {
              url: `${baseUrl}/api/mcp`,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
      instructions: ["Save under ~/.cursor/mcp.json and enable unrift-cloud in Cursor MCP settings."],
    }),
  },
  {
    id: "windsurf",
    label: "Windsurf",
    category: "desktop",
    supportedMethods: ["remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports remote serverUrl MCP configuration.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "mcp_config.json",
      language: "json",
      content: JSON.stringify(
        {
          mcpServers: {
            "unrift-cloud": {
              serverUrl: `${baseUrl}/api/mcp`,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
      instructions: ["Add to ~/.codeium/windsurf/mcp_config.json and refresh MCP servers."],
    }),
  },
  {
    id: "qoder",
    label: "Qoder",
    category: "desktop",
    supportedMethods: ["remote-mcp", "api"],
    supportLevel: "partial",
    note: "Connect via standard Streamable HTTP MCP or REST Gateway API.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "mcp.json",
      language: "json",
      content: JSON.stringify(
        { mcpServers: { "unrift-cloud": { url: `${baseUrl}/api/mcp`, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      ),
      instructions: ["Paste into Qoder MCP server configuration and restart the session."],
    }),
  },
  {
    id: "cline",
    label: "Cline / Roo Code",
    category: "desktop",
    supportedMethods: ["remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports streamableHttp MCP servers in cline_mcp_settings.json.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "cline_mcp_settings.json",
      language: "json",
      content: JSON.stringify(
        {
          mcpServers: {
            "unrift-cloud": {
              url: `${baseUrl}/api/mcp`,
              type: "streamableHttp",
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
      instructions: ["Merge into Cline / Roo Code MCP settings JSON."],
    }),
  },
  {
    id: "opencode",
    label: "OpenCode / Continue",
    category: "desktop",
    supportedMethods: ["remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports remote HTTP MCP configuration.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "opencode.json",
      language: "json",
      content: JSON.stringify(
        {
          mcp: {
            "unrift-cloud": {
              type: "remote",
              url: `${baseUrl}/api/mcp`,
              headers: { Authorization: `Bearer ${token}` },
              enabled: true,
            },
          },
        },
        null,
        2,
      ),
      instructions: ["Merge into opencode.json (or Continue MCP settings using streamable-http)."],
    }),
  },
  {
    id: "claude-web",
    label: "Claude (Web Connector)",
    category: "web",
    supportedMethods: ["oauth", "remote-mcp"],
    supportLevel: "verified_spec",
    note: "Supports custom Remote MCP Connectors with OAuth 2.1 + PKCE discovery (/.well-known/oauth-authorization-server).",
    buildConfig: ({ baseUrl }) => ({
      filename: "claude-connector.txt",
      language: "text",
      content: `Remote MCP Server URL:\n${baseUrl}/api/mcp\n\nOAuth Discovery:\n${baseUrl}/.well-known/oauth-authorization-server\n${baseUrl}/.well-known/oauth-protected-resource`,
      instructions: [
        "Open Claude → Settings → Connectors → Add custom connector.",
        `Paste ${baseUrl}/api/mcp as the Remote MCP Server URL.`,
        "Authorize once via the UNRIFT Cloud OAuth consent page (TOTP sign-in).",
        "No desktop app is required for cloud-resident operations.",
      ],
    }),
  },
  {
    id: "chatgpt-web",
    label: "ChatGPT (Actions / MCP)",
    category: "web",
    supportedMethods: ["api", "oauth", "remote-mcp"],
    supportLevel: "partial",
    note: "Use the OpenAPI 3.1 schema for Custom GPT Actions or OAuth Remote MCP where enabled by your plan.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "chatgpt-action.txt",
      language: "text",
      content: `OpenAPI Schema URL:\n${baseUrl}/api/gateway/openapi.json\n\nAuthentication: Bearer API Key\nToken: ${token}\n\nMCP URL (where enabled):\n${baseUrl}/api/mcp`,
      instructions: [
        "In ChatGPT Custom GPT → Actions → Import from URL.",
        `Paste ${baseUrl}/api/gateway/openapi.json.`,
        "Select Authentication → API Key → Bearer and paste the connection token once.",
      ],
    }),
  },
  {
    id: "gemini-web",
    label: "Gemini (Web)",
    category: "web",
    supportedMethods: ["api"],
    supportLevel: "limited",
    note: "Consumer Gemini Web does not currently accept arbitrary external Remote MCP connectors. Use Gemini CLI or the REST Gateway API instead.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "gemini-api-alternative.sh",
      language: "bash",
      content: `# Gemini Web limitation: use Gemini CLI or direct REST API:\ncurl -sS ${baseUrl}/api/gateway/execute \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"op":"workspace.overview","args":{}}'`,
      instructions: [
        "Consumer Gemini Web cannot mount third-party Remote MCP servers directly.",
        "Use the Gemini CLI integration template for full native MCP support.",
      ],
    }),
  },
  {
    id: "chatgpt-dots",
    label: "ChatGPT Dots (Agent AI)",
    category: "agent",
    supportedMethods: ["api", "oauth", "remote-mcp"],
    supportLevel: "partial",
    note: "Persistent OpenAI ChatGPT Dot operating via OpenAPI Actions (/api/gateway/openapi.json) with Bearer agent token.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "chatgpt-dot-actions.txt",
      language: "text",
      content: `OpenAPI Schema URL:\n${baseUrl}/api/gateway/openapi.json\n\nAuthentication: Bearer API Key\nToken: ${token}\n\nBootstrap call:\nPOST ${baseUrl}/api/gateway/execute { "op": "agent.self", "args": {} }`,
      instructions: [
        "Import /api/gateway/openapi.json into your ChatGPT Dot Actions configuration.",
        "Configure Bearer API Key authentication using the issued agent token once.",
        "Start every run with op='agent.self' to pull assigned tasks, messages, and handoffs.",
      ],
    }),
  },
  {
    id: "muse",
    label: "Muse Agent (Agent AI)",
    category: "agent",
    supportedMethods: ["api", "remote-mcp"],
    supportLevel: "partial",
    note: "Meta Muse Custom Connector via authenticated REST or Remote MCP. Complete setup in Muse using its secure credentials store.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "muse-agent.sh",
      language: "bash",
      content: `curl -sS -X POST "${baseUrl}/api/gateway/execute" \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"op":"agent.self","args":{}}'`,
      instructions: ["Ask Muse to add a UNRIFT Custom Connector; enter the scoped API key only in its secure credentials dialog.", "Use Remote MCP or the REST gateway; verify the existing agent identity with agent.self."],
    }),
  },
  {
    id: "gemini-agent",
    label: "Gemini Autonomous Agent (Agent AI)",
    category: "agent",
    supportedMethods: ["remote-mcp", "api"],
    supportLevel: "verified_spec",
    note: "Google Gemini ADK, Vertex, or CLI autonomous agent supporting Remote MCP Streamable HTTP.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "gemini-agent-mcp.json",
      language: "json",
      content: JSON.stringify(
        { mcpServers: { "unrift-agent": { httpUrl: `${baseUrl}/api/mcp`, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      ),
      instructions: ["Mount /api/mcp in Gemini CLI/ADK and invoke unrift_agent_bootstrap on startup."],
    }),
  },
  {
    id: "grok-agent",
    label: "Grok Autonomous Agent (Agent AI)",
    category: "agent",
    supportedMethods: ["api", "remote-mcp"],
    supportLevel: "partial",
    note: "xAI Grok worker via authenticated REST Gateway or MCP tool runner.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "grok-agent.sh",
      language: "bash",
      content: `curl -sS -X POST "${baseUrl}/api/gateway/execute" \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"op":"agent.self","args":{}}'`,
      instructions: ["Pass the Bearer token in Authorization header to discover and claim queued tasks."],
    }),
  },
  {
    id: "claude-agent",
    label: "Claude Agent (Agent AI)",
    category: "agent",
    supportedMethods: ["remote-mcp", "oauth", "api"],
    supportLevel: "verified_spec",
    note: "Anthropic Claude Agent SDK / Connector worker supporting Remote MCP, OAuth 2.1, and isolated browser session exchange.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "claude-agent-mcp.json",
      language: "json",
      content: JSON.stringify(
        { mcpServers: { "unrift-agent": { url: `${baseUrl}/api/mcp`, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      ),
      instructions: [
        "Mount /api/mcp with the scoped agent Bearer token or connect via OAuth 2.1.",
        `Browser-capable runners may POST ${baseUrl}/api/agents/browser-session with Bearer auth for an isolated short-lived cookie.`,
      ],
    }),
  },
  {
    id: "typescript-agent",
    label: "TypeScript / Node Agent",
    category: "agent",
    supportedMethods: ["api", "remote-mcp", "sdk"],
    supportLevel: "verified_spec",
    note: "Zero-dependency fetch client against /api/gateway/* or Streamable HTTP MCP.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "unrift-agent.ts",
      language: "typescript",
      content: `const res = await fetch("${baseUrl}/api/gateway/execute", {\n  method: "POST",\n  headers: {\n    "Authorization": "Bearer ${token}",\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({ op: "workspace.overview", args: {} }),\n});\nconsole.log(await res.json());`,
      instructions: ["Set UNRIFT_CLOUD_TOKEN in your agent environment and invoke /api/gateway/execute."],
    }),
  },
  {
    id: "python-agent",
    label: "Python Agent",
    category: "agent",
    supportedMethods: ["api", "remote-mcp"],
    supportLevel: "verified_spec",
    note: "Standard urllib / requests client for autonomous Python workers.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "unrift_agent.py",
      language: "python",
      content: `import urllib.request, json\nreq = urllib.request.Request(\n    "${baseUrl}/api/gateway/execute",\n    data=json.dumps({"op": "workspace.overview", "args": {}}).encode(),\n    headers={"Authorization": "Bearer ${token}", "Content-Type": "application/json"},\n)\nprint(json.loads(urllib.request.urlopen(req).read().decode()))`,
      instructions: ["Use in any Python 3.9+ worker without external SDK dependencies."],
    }),
  },
  {
    id: "rust-agent",
    label: "Rust Agent",
    category: "agent",
    supportedMethods: ["api", "remote-mcp"],
    supportLevel: "verified_spec",
    note: "Direct HTTPS integration with reqwest / hyper and Bearer auth.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "unrift_agent.rs",
      language: "rust",
      content: `let body = client\n    .post("${baseUrl}/api/gateway/execute")\n    .bearer_auth("${token}")\n    .json(&serde_json::json!({ "op": "workspace.overview", "args": {} }))\n    .send().await?\n    .json::<serde_json::Value>().await?;`,
      instructions: ["Read the token from env var UNRIFT_CLOUD_TOKEN at runtime; never hardcode in source."],
    }),
  },
  {
    id: "custom",
    label: "Custom Integration",
    category: "custom",
    supportedMethods: ["remote-mcp", "api", "oauth", "custom"],
    supportLevel: "verified_spec",
    note: "Vendor-neutral standard HTTPS REST + Streamable HTTP MCP endpoint.",
    buildConfig: ({ baseUrl, token }) => ({
      filename: "unrift-curl.sh",
      language: "bash",
      content: `# 1. Discover capabilities\ncurl -sS -H "Authorization: Bearer ${token}" "${baseUrl}/api/gateway/search?q=project"\n\n# 2. Execute any authorized operation\ncurl -sS -X POST "${baseUrl}/api/gateway/execute" \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"op":"workspace.overview","args":{}}'`,
      instructions: [
        `Remote MCP: ${baseUrl}/api/mcp`,
        `REST Gateway: ${baseUrl}/api/gateway/{search,execute}`,
        `OpenAPI 3.1: ${baseUrl}/api/gateway/openapi.json`,
      ],
    }),
  },
];

export function getHostTemplate(id: string): HostTemplate | undefined {
  return HOST_TEMPLATES.find((h) => h.id === id);
}
