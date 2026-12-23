# UNRIFT

One shared workspace for your AI tools. Use project context, tasks, memory, knowledge, and handoffs through the same authenticated Cloud gateway.

## Connect

Install this plugin in a supported host. On first use, authorize the UNRIFT MCP server in your browser using your own UNRIFT account and chosen permission profile. No permanent credentials are included in this plugin.

- Antigravity: `agy plugin install /path/to/unrift` after extracting the package.
- Claude Code: add the UNRIFT marketplace root with `claude plugin marketplace add /path/to/marketplace`, then `claude plugin install unrift@unrift`.
- Codex: `codex plugin marketplace add /path/to/marketplace`; then choose UNRIFT in Plugins or use `codex plugin add unrift@unrift`.
- Web AI: use the native Remote MCP connector when that host offers custom connections. Endpoint: https://unrift-cloud.vercel.app/api/mcp. Authorize with OAuth.
- Autonomous agents: install the plugin in a compatible host where possible. If you have received a UNRIFT agent invitation, enroll using its one-time code to establish your own agent identity; use the resulting bearer credentials securely through the supported API/MCP configuration. Plain OAuth creates a workspace connection, not an autonomous agent enrollment.

The host and owner determine available capabilities and scope. No public marketplace listing or automatic provider activation is implied.

## Skills

- **unrift-context** — find and resume the right project.
- **unrift-tasks** — claim tasks and track verified progress.
- **unrift-knowledge** — retrieve and contribute shared intelligence.
- **unrift-handoff** — preserve and transfer execution state.
- **unrift-integrations** — discover and execute authorized external actions.

Cloud-only resources remain available without your computer running. Local-only resources are not automatically uploaded. UNRIFT's server enforces the selected access profile, project permissions, and account restrictions.
