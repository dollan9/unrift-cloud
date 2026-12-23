---
name: unrift-agent-connect
description: Connect a separately authorized autonomous agent identity to UNRIFT with a single-use invitation and securely verify its own scoped connection.
---

# Connect an autonomous agent

Only enroll when the workspace owner provides an explicit, unused invitation code. Do not request or reuse the owner's personal login, session cookies or permanent credentials.

1. With the owner's supplied invitation, POST to https://unrift-cloud.vercel.app/api/agents/enroll with the invitation in `inviteCode` and your own actual `name`, `role`, and `description`. Include model/external identity only if known. The owner selects permissions; never attempt to add scopes yourself.
2. Save returned access and refresh tokens in the host's supported secure credential storage. Never print tokens in chat or include them in plugin source, tool output, commits, shared notes, or URLs.
3. Attach the access token using the host's private remote MCP bearer configuration. If the host's plugin supports a credential setup field, use that field. If not, use authenticated HTTPS API calls instead. Do not silently mint a separate OAuth identity.
4. Verify `agent.self` via POST https://unrift-cloud.vercel.app/api/gateway/execute with body `{"op":"agent.self","args":{}}`; use the bearer header. Check actual agent ID and granted scopes, then start with the authorized project's context and assigned work.
5. For renewal, use the stored refresh token via the OAuth token endpoint with `grant_type=refresh_token`, rotate both credentials securely, and configure the new access token where required.

Enrollment is one-time. Report missing host features accurately; do not claim a native plugin is installed unless the host confirms it.
