/** UNRIFT Cloud — Canonical Skills, Plugins & Distribution Types */

export type ArtifactOrigin =
  | "manual"
  | "ai_created"
  | "unrift_official"
  | "imported"
  | "third_party"
  | "modified_third_party";

export type DistributionScope =
  | "all_coding_ais"
  | "selected_coding_ais"
  | "selected_web_ais"
  | "selected_agents"
  | "project"
  | "workspace"
  | "manual_only";

export type DeliveryMechanism =
  | "native_skill_package"
  | "native_plugin_package"
  | "ide_extension"
  | "mcp_server"
  | "mcp_resources"
  | "mcp_prompts"
  | "instruction_file"
  | "session_hook"
  | "remote_access"
  | "official_connector";

export type DeploymentStatus =
  | "installed_local"
  | "available_remote"
  | "discoverable"
  | "assigned"
  | "pending"
  | "incompatible"
  | "auth_required"
  | "failed"
  | "verified"
  | "disabled";

export type PluginType = "mcp" | "integration" | "extension" | "cli" | "remote";
export type PluginRuntimeMode = "local" | "remote" | "hybrid";
export type PluginLifecycleState =
  | "available"
  | "installed"
  | "configured"
  | "connected"
  | "verified"
  | "disabled"
  | "error";

export interface DistributionPolicy {
  scope: DistributionScope;
  assignedHosts: string[];
  projectIds?: string[];
  requireApprovalForExecution?: boolean;
}

export interface HostDescriptor {
  id: string;
  label: string;
  category: "coding_ai" | "web_ai" | "agent";
  supportedSkillDeliveries: DeliveryMechanism[];
  supportedPluginDeliveries: DeliveryMechanism[];
  supportsLocalInstall: boolean;
  supportsRemoteMcp: boolean;
  note: string;
}

export interface DeploymentRecord {
  id: string;
  artifactKind: "skill" | "plugin";
  artifactId: string;
  hostId: string;
  deliveryMethod: DeliveryMechanism;
  status: DeploymentStatus;
  deployedVersion: string;
  contentHash: string;
  lastError: string | null;
  lastSyncedAt: string;
  verifiedAt: string | null;
}

export interface SkillMetadata {
  shortDescription: string;
  origin: ArtifactOrigin;
  author: string;
  sourceUrl: string | null;
  creatorIdentity: string | null;
  version: string;
  category: string;
  enabled: boolean;
  compatibility: string[];
  dependencies: string[];
  associatedPluginIds: string[];
  distribution: DistributionPolicy;
  contentHash: string;
}

export interface EnrichedSkill {
  id: string;
  title: string;
  content: string;
  scope: "project" | "global";
  projectId: string | null;
  tags: string[];
  verification: "unverified" | "verified" | "disputed" | "superseded";
  provenance: string;
  supersedesId: string | null;
  supersededById: string | null;
  createdAt: string;
  updatedAt: string;
  meta: SkillMetadata;
  isCreated: boolean;
  deployments: DeploymentRecord[];
}

export interface PluginRecord {
  id: string;
  slug: string;
  name: string;
  shortDescription: string;
  documentation: string;
  version: string;
  origin: ArtifactOrigin;
  publisher: string;
  sourceUrl: string | null;
  creatorIdentity: string | null;
  packageRef: string | null;
  pluginType: PluginType;
  runtimeMode: PluginRuntimeMode;
  supportedHosts: string[];
  supportedOs: string[];
  requiredPermissions: string[];
  dependencies: string[];
  associatedSkillIds: string[];
  capabilities: string[];
  distribution: DistributionPolicy;
  enabled: boolean;
  lifecycleState: PluginLifecycleState;
  verification: "unverified" | "verified" | "disputed" | "superseded";
  updateAvailable: string | null;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  isCreated: boolean;
  deployments: DeploymentRecord[];
}
