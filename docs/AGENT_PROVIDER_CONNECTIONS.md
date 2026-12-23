# Connecting agents across providers

Every agent identity, regardless of provider, uses the same canonical Cloud gateway
and permissions. Full Access grants all ordinary gateway operations, not owner
administration. Read Only and project-scoped grants remain restricted. Provider
tool approval, account availability, scheduler and browser capabilities are
independent of UNRIFT permissions.

| Provider | Recommended connection | Alternative |
|---|---|---|
| Meta Muse | Custom Connector receiving its own API key in Secure Credentials | REST client or Remote MCP |
| ChatGPT Dot | Single-use agent enrollment through HTTPS | Configured API / OpenAPI or Remote MCP if available |
| Gemini agent | CLI/ADK Remote MCP or REST | Owner-issued agent API key |
| Claude agent | Agent SDK / Claude Code Remote MCP or REST | Owner-issued agent API key |
| Grok agent | HTTPS agent enrollment in a compatible runtime | Owner-issued API key / MCP runner |
| Custom agent | REST or Remote MCP | Owner-issued API key |

Native coding plugins remain available under Connections. Browser ChatGPT, Claude
and Gemini products have their own integration constraints; don't assume that
consumer chat can install arbitrary plugins. OAuth connections are independent
identities unless explicitly bound to a registered agent.

## Muse private connector (no public listing required)

Agents > Connect an agent > Meta > choose access level > Create API key. Copy
the connector instruction into Muse, but paste the API key only into the secure
credential dialog. Configure `https://unrift-cloud.vercel.app/api/mcp` as
Streamable HTTP MCP where supported, or import
`https://unrift-cloud.vercel.app/api/gateway/openapi.json` for REST.
Use Authorization: Bearer with the issued key. Check the returned agent ID via
`unrift_agent_bootstrap` or `POST /api/gateway/execute {"op":"agent.self","args":{}}`.
Then select Verify connection in UNRIFT. The status requires a real successful
identity call, not merely credential issuance. If a later API call changes the
last-operation telemetry, rerun the identity check before verification.
Access keys expire after 90 days by default. Refresh if the host supports secure
rotation, otherwise rotate from the existing agent profile and replace the key
in the credential store. Revoke the agent to stop access. Do not copy tokens
into chat, URLs, logs or shared handoffs.

Meta's [connector guidelines](https://platform.muse.ai/docs) and
[connector help](https://www.meta.com/help/superintelligence/1687253048996149/)
describe connector authentication and approval constraints. A private custom
connector is not a public registry listing; no public submission was made.
Provider-side permission prompts still apply.

## Verify the shared contract

Discover operations through GET /api/gateway/search or MCP unrift_search.
Retrieve exact schemas through search with op or unrift_schema. Execute via REST
or MCP unrift_execute; both routes apply identical server-side grants.
Agent identities are separate; the workspace and canonical project records are
shared. A runtime without authenticated outbound HTTPS/MCP cannot be fully
connected until it supports a compatible integration surface.
