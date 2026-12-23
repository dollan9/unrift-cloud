# UNRIFT private plugin distribution

UNRIFT Cloud → Connections now offers native, versioned plugin packages and web/agent connection paths. These are private packages, not listings in any public marketplace. Each package includes actual native manifests, a hosted HTTPS MCP server, shared skills and setup documentation. The server implements all authorized operations; no tool data, tokens, cookies or credentials are bundled.

## Install

| Host | Private install | Authentication |
| --- | --- | --- |
| Antigravity | Download/extract `unrift-antigravity.zip`, run `agy plugin install ./unrift-antigravity` or install local directory | Native OAuth with DCR/PKCE |
| Qoder | Extensions → Plugins → Add Plugin → Import `unrift-qoder.zip` | Native remote MCP OAuth |
| Codex / ChatGPT desktop | Extract `unrift-marketplace.zip`; add the local marketplace with `codex plugin marketplace add ./unrift-marketplace` and install `unrift@unrift` | OAuth with DCR |
| Claude Code | Extract the same marketplace ZIP; `claude plugin marketplace add ./unrift-marketplace`, `claude plugin install unrift@unrift` | Native remote MCP OAuth |
| Gemini CLI | Extract `unrift-gemini.zip`; `gemini extensions install ./unrift-gemini`; use /mcp auth if prompted | MCP OAuth discovery |
| Web AI | Add the authenticated Remote MCP URL in a host with custom connector support; portable ZIP where host supports import | OAuth and owner consent |
| Autonomous agent | Give the agent a single-use invitation. Install the private Agent Plugins ZIP in compatible hosts, or install the Antigravity agent ZIP; bind the separate agent-specific credential in the supported private bearer setup | Agent enrollment, scoped bearer; API fallback for other hosts |

An ordinary OAuth connection belongs to the selected host, while agent enrollment creates an individually identifiable agent. Do not mix the two credentials. No installed plugin can force a third-party host to support APIs, remote activation, or native marketplace import where it does not.

## Build and verification

Canonical source: `plugins/unrift/`. Native manifests are generated from the same skills and MCP endpoint using `python3 scripts/package-unrift-plugins.py`. The output is stored under `plugins/` and `public/install/`. Run `python3 scripts/package-unrift-plugins.py --check` to fail on stale generated files. Archives are deterministic and built only from an explicit file allowlist.

The Antigravity, Claude Code and Codex plugin installation flows were tested using isolated configuration folders; the real host authorization flow still needs owner sign-in. Qoder and Gemini packages use official documented manifest formats but have not yet been imported on their live hosts. The automated synthetic OAuth integration test covers registration, owner-only consent, PKCE token exchange, MCP initialization and tools discovery, and token refresh; no production account or records are involved.

Official format references:
- [Antigravity build plugins](https://antigravity.google/docs/build-plugins/)
- [OpenAI package plugins](https://developers.openai.com/plugins/build/plugins)
- [Claude Code plugin manifest](https://code.claude.com/docs/en/plugins/manifest-reference)
- [Qoder remote MCP plugin packaging](https://docs.qoder.com/developers/plugins/package-mcp)
- [Gemini CLI extension reference](https://geminicli.com/docs/extensions/reference/)

Public marketplace listing would require separate publisher verification, security/privacy review, and submission. No claims of public marketplace approval are made.
