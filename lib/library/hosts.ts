import type { DeliveryMechanism, DeploymentStatus, DistributionPolicy, HostDescriptor } from "./types";

/**
 * Canonical AI Host Compatibility Registry for Skills and Plugins distribution.
 * Honestly distinguishes local package installation from remote MCP / discoverable access.
 */
export const AI_HOST_REGISTRY: readonly HostDescriptor[] = [
  {
    id: "cursor",
    label: "Cursor",
    category: "coding_ai",
    supportedSkillDeliveries: ["native_skill_package", "instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["mcp_server", "ide_extension"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Syncs skills via native skill directory or rules and plugins via MCP.",
  },
  {
    id: "claude-code",
    label: "Claude Code",
    category: "coding_ai",
    supportedSkillDeliveries: ["native_skill_package", "session_hook", "mcp_resources"],
    supportedPluginDeliveries: ["native_plugin_package", "mcp_server"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Supports native plugin marketplace packages, skills, and OAuth MCP.",
  },
  {
    id: "codex",
    label: "Codex",
    category: "coding_ai",
    supportedSkillDeliveries: ["native_skill_package", "instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["native_plugin_package", "mcp_server"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Supports local plugin marketplace packages and canonical skill packs.",
  },
  {
    id: "qoder",
    label: "Qoder",
    category: "coding_ai",
    supportedSkillDeliveries: ["native_skill_package", "mcp_resources"],
    supportedPluginDeliveries: ["native_plugin_package", "mcp_server"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Imports ZIP plugin packages and connects through Streamable HTTP MCP.",
  },
  {
    id: "kilo-code",
    label: "Kilo Code",
    category: "coding_ai",
    supportedSkillDeliveries: ["instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["mcp_server", "ide_extension"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Receives skills via instruction files and MCP resources; tools via MCP.",
  },
  {
    id: "cline",
    label: "Cline",
    category: "coding_ai",
    supportedSkillDeliveries: ["instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["mcp_server"],
    supportsLocalInstall: false,
    supportsRemoteMcp: true,
    note: "Consumes UNRIFT skills via MCP resources or rules and tools via MCP server.",
  },
  {
    id: "roo-code",
    label: "Roo Code",
    category: "coding_ai",
    supportedSkillDeliveries: ["instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["mcp_server"],
    supportsLocalInstall: false,
    supportsRemoteMcp: true,
    note: "Consumes UNRIFT skills via MCP resources or modes and tools via MCP server.",
  },
  {
    id: "windsurf",
    label: "Windsurf",
    category: "coding_ai",
    supportedSkillDeliveries: ["instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["mcp_server"],
    supportsLocalInstall: false,
    supportsRemoteMcp: true,
    note: "Uses Cascade rules for skill summaries and Remote MCP for live access.",
  },
  {
    id: "antigravity",
    label: "Google Antigravity",
    category: "coding_ai",
    supportedSkillDeliveries: ["native_skill_package", "mcp_resources"],
    supportedPluginDeliveries: ["native_plugin_package", "mcp_server"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Supports native plugin install (agy plugin install), skills, and MCP.",
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    category: "coding_ai",
    supportedSkillDeliveries: ["native_skill_package", "mcp_resources"],
    supportedPluginDeliveries: ["native_plugin_package", "mcp_server"],
    supportsLocalInstall: true,
    supportsRemoteMcp: true,
    note: "Supports Gemini extensions, bundled skills, and /mcp auth.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    category: "coding_ai",
    supportedSkillDeliveries: ["instruction_file", "mcp_resources"],
    supportedPluginDeliveries: ["mcp_server"],
    supportsLocalInstall: false,
    supportsRemoteMcp: true,
    note: "Connects via MCP and discovers canonical skills remotely.",
  },
  {
    id: "github-copilot",
    label: "GitHub Copilot",
    category: "coding_ai",
    supportedSkillDeliveries: ["instruction_file", "mcp_prompts"],
    supportedPluginDeliveries: ["mcp_server", "official_connector"],
    supportsLocalInstall: false,
    supportsRemoteMcp: true,
    note: "Receives instruction files and MCP tools/prompts when configured.",
  },
];

export function getHostDescriptor(hostId: string): HostDescriptor | undefined {
  return AI_HOST_REGISTRY.find((h) => h.id === hostId);
}

export function resolveHostTargets(
  policy: DistributionPolicy,
  compatibleHosts?: string[],
): HostDescriptor[] {
  const compatSet =
    compatibleHosts && compatibleHosts.length > 0 ? new Set(compatibleHosts) : null;

  let base: readonly HostDescriptor[];
  switch (policy.scope) {
    case "all_coding_ais":
      base = AI_HOST_REGISTRY.filter((h) => h.category === "coding_ai");
      break;
    case "selected_coding_ais":
    case "selected_web_ais":
    case "selected_agents":
      base = AI_HOST_REGISTRY.filter((h) => policy.assignedHosts.includes(h.id));
      break;
    case "manual_only":
      base = [];
      break;
    case "project":
    case "workspace":
    default:
      base =
        policy.assignedHosts.length > 0
          ? AI_HOST_REGISTRY.filter((h) => policy.assignedHosts.includes(h.id))
          : AI_HOST_REGISTRY.filter((h) => h.category === "coding_ai");
      break;
  }

  return compatSet ? base.filter((h) => compatSet.has(h.id)) : [...base];
}

export function selectDeliveryMethod(
  host: HostDescriptor,
  kind: "skill" | "plugin",
): DeliveryMechanism {
  const list = kind === "skill" ? host.supportedSkillDeliveries : host.supportedPluginDeliveries;
  return list[0] ?? "remote_access";
}

export function computeHonestDeploymentStatus(params: {
  enabled: boolean;
  kind: "skill" | "plugin";
  host: HostDescriptor;
  isConnectedHost: boolean;
  requiresApproval?: boolean;
}): DeploymentStatus {
  if (!params.enabled) return "disabled";
  if (params.kind === "plugin" && params.requiresApproval && !params.isConnectedHost) {
    return "auth_required";
  }
  if (params.isConnectedHost) {
    return params.host.supportsLocalInstall ? "assigned" : "available_remote";
  }
  return "discoverable";
}

export const DELIVERY_LABELS: Record<DeliveryMechanism, string> = {
  native_skill_package: "Native skill package",
  native_plugin_package: "Native plugin package",
  ide_extension: "IDE extension",
  mcp_server: "MCP server",
  mcp_resources: "MCP resources",
  mcp_prompts: "MCP prompts",
  instruction_file: "Instruction file",
  session_hook: "Session hook",
  remote_access: "Remote access",
  official_connector: "Official connector",
};

export const DEPLOYMENT_STATUS_LABELS: Record<DeploymentStatus, { label: string; tone: "success" | "warning" | "danger" | "muted" }> = {
  verified: { label: "Verified", tone: "success" },
  installed_local: { label: "Installed locally", tone: "success" },
  available_remote: { label: "Available remotely", tone: "muted" },
  discoverable: { label: "Discoverable", tone: "muted" },
  assigned: { label: "Assigned", tone: "warning" },
  pending: { label: "Pending", tone: "warning" },
  auth_required: { label: "Auth required", tone: "warning" },
  incompatible: { label: "Incompatible", tone: "danger" },
  failed: { label: "Failed", tone: "danger" },
  disabled: { label: "Disabled", tone: "muted" },
};
