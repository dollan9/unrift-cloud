# UNRIFT Cloud — Universal AI Connections Gateway Guide

## 1. Endpoints

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/mcp` | `Authorization: Bearer uc_...` | Streamable HTTP Remote MCP JSON-RPC 2.0 (`2025-03-26`, `2024-11-05`) |
| `GET /api/gateway/search?q=...&op=...` | `Authorization: Bearer uc_...` | Compact capability discovery & schema-on-demand (55+ ops) |
| `POST /api/gateway/execute` | `Authorization: Bearer uc_...` | Execute any authorized workspace operation |
| `GET /api/gateway/openapi.json` | Public (schema only) | OpenAPI 3.1 specification for Actions / REST clients |
| `GET /.well-known/oauth-authorization-server` | Public | OAuth 2.1 discovery metadata |
| `GET /.well-known/oauth-protected-resource` | Public | RFC 9728 MCP protected resource metadata |
| `GET /.well-known/mcp` | Public | UNRIFT MCP discovery descriptor |
| `POST /api/oauth/register` | Public | RFC 7591 Dynamic Client Registration (HTTPS or loopback redirect URIs) |
| `GET /oauth/authorize` | Human TOTP session | One-time OAuth consent UI |
| `POST /api/oauth/token` | PKCE `S256` / refresh token | Authorization code exchange & refresh-token rotation |
| `/api/workspace/connections/**` | Human TOTP session | Connections management, token rotation, revocation & live test probe |

## 2. Installable plugins

Use Connections → UNRIFT to download the actual host-specific plugins. See [UNRIFT private plugin distribution](UNRIFT_PLUGINS.md) for installation, OAuth, and the separately enrolled Agent AI packages. Manual MCP/API configuration remains available.

## Host Compatibility Matrix

| Host | Category | Integration Method | Status |
| --- | --- | --- | --- |
| Claude Code | Desktop AI | Remote MCP (Streamable HTTP) / CLI | Implemented; awaiting real-host test |
| Codex | Desktop AI | Remote MCP (`config.toml` + `bearer_token_env_var`) | Implemented; awaiting real-host test |
| Gemini CLI | Desktop AI | Remote MCP (`settings.json`) | Implemented; awaiting real-host test |
| Antigravity | Desktop AI | Remote MCP (`mcp_config.json`) | Implemented; awaiting real-host test |
| Cursor / Windsurf / Cline / Roo Code / OpenCode | Desktop AI | Remote MCP (`streamableHttp` / `url`) | Implemented; awaiting real-host test |
| Qoder | Desktop AI | Remote MCP / REST Gateway | Partially supported (host config dependent) |
| Claude (Web Connector) | Web AI | OAuth 2.1 + PKCE S256 + Remote MCP | Implemented; awaiting real-host test |
| ChatGPT (Custom GPT Actions) | Web AI | OpenAPI 3.1 (`/api/gateway/openapi.json`) + Bearer | Implemented; awaiting real-host test |
| Gemini (Web) | Web AI | REST API / Gemini CLI alternative | Unsupported natively by external host |
| Rust / Python / TypeScript Agents | Autonomous | Bearer token + REST Gateway / Remote MCP | Implemented and verified via tests |

## 3. Permission Profiles

- **Read-only**: All `*:read` scopes.
- **Project collaborator**: Read + task claiming/writes + docs/memory/channels/continuity/files.
- **Full Workspace Access**: All ordinary workspace operations across projects, tasks, milestones, docs, databases, channels, checkpoints, handoffs, artifacts, automations, analytics, sync, and diagnostics.
- **Protected owner capabilities (always excluded from AI connections)**: `account:admin`, `connections:admin`, `permissions:grant`, `rules:activate_hard`, `secrets:read`. AI rule proposals (`rules.propose`) are always stored as `unverified` for owner activation.

## 4. Security Lifecycle

- Tokens (`uc_...`, `ucr_...`) are generated with 24 CSPRNG bytes and stored **only as SHA-256 hashes**.
- Verified in constant time (`crypto.timingSafeEqual`).
- Shown **once** on creation or rotation.
- **Rotation and revocation** immediately invalidate both access and refresh tokens.
- On Vercel serverless without `UNRIFT_WORKSPACE_DIR`, `connections.json` and `workspace.json` live in `/tmp` (ephemeral across cold starts). Configure a persistent host / adapter store for durable production persistence.

## 5. Quick Examples

### cURL (Discover + Execute)
```bash
curl -sS -H "Authorization: Bearer $UNRIFT_CLOUD_TOKEN" \
  "https://unrift-cloud.vercel.app/api/gateway/search?q=handoff"

curl -sS -X POST "https://unrift-cloud.vercel.app/api/gateway/execute" \
  -H "Authorization: Bearer $UNRIFT_CLOUD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"op":"workspace.overview","args":{}}'
```

### Remote MCP (JSON-RPC 2.0)
```bash
curl -sS -X POST "https://unrift-cloud.vercel.app/api/mcp" \
  -H "Authorization: Bearer $UNRIFT_CLOUD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
