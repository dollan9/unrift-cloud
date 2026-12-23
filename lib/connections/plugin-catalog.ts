/** Private packages generated from plugins/unrift; installation does not grant authorization. */
export const UNRIFT_PLUGIN_INSTALLS = {
  antigravity: {
    title: "Antigravity", archive: "unrift-antigravity.zip",
    instructions: "Extract the ZIP into a folder named unrift-antigravity, then install from that folder in Plugins or run the command. Authorize UNRIFT when prompted.",
    command: "agy plugin install ./unrift-antigravity",
  },
  qoder: {
    title: "Qoder", archive: "unrift-qoder.zip",
    instructions: "Open Extensions → Plugins → Add Plugin → Import plugin. Select the ZIP, enable UNRIFT, then authorize the MCP connection.",
  },
  codex: {
    title: "Codex / ChatGPT desktop", archive: "unrift-marketplace.zip",
    instructions: "Extract the ZIP into a folder named unrift-marketplace, add the local marketplace, then install UNRIFT from Plugins. Authorize its MCP connection.",
    command: "codex plugin marketplace add ./unrift-marketplace\ncodex plugin add unrift@unrift",
  },
  "claude-code": {
    title: "Claude Code", archive: "unrift-marketplace.zip",
    instructions: "Extract the ZIP into a folder named unrift-marketplace. Add the marketplace, install UNRIFT, then complete MCP OAuth.",
    command: "claude plugin marketplace add ./unrift-marketplace\nclaude plugin install unrift@unrift",
  },
  "gemini-cli": {
    title: "Gemini CLI", archive: "unrift-gemini.zip",
    instructions: "Extract the ZIP into a folder named unrift-gemini, install the extension, then use /mcp auth if prompted.",
    command: "gemini extensions install ./unrift-gemini",
  },
} as const;

export type PluginHostId = keyof typeof UNRIFT_PLUGIN_INSTALLS;
export function isPluginHost(id: string): id is PluginHostId {
  return Object.prototype.hasOwnProperty.call(UNRIFT_PLUGIN_INSTALLS, id);
}

/** Client names are descriptive metadata, never trusted for authorization. */
export function oauthHostMetadata(clientName: string): { hostId: string; category: "desktop" | "web" | "custom" } {
  const name = clientName.toLowerCase();
  if (name.includes("antigravity")) return { hostId: "antigravity", category: "desktop" };
  if (name.includes("qoder")) return { hostId: "qoder", category: "desktop" };
  if (name.includes("codex")) return { hostId: "codex", category: "desktop" };
  if (name.includes("claude code")) return { hostId: "claude-code", category: "desktop" };
  if (name.includes("gemini cli")) return { hostId: "gemini-cli", category: "desktop" };
  if (name.includes("claude")) return { hostId: "claude-web", category: "web" };
  if (name.includes("chatgpt") || name.includes("openai")) return { hostId: "chatgpt-web", category: "web" };
  return { hostId: "custom", category: "custom" };
}
