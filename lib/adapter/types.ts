/** Unrift Cloud · adapter contract v1.0 */

export type AdapterMode = "live" | "mock" | "unconfigured";
export type ConnectionStatus = "connected" | "degraded" | "disconnected";

export interface Capabilities {
  overview: boolean;
  storage: boolean;
  explorer: boolean;
  downloads: boolean;
  backups: boolean;
  restore: boolean;
  integrity: boolean;
  pairing: boolean;
  devices: boolean;
  policy: boolean;
  events: boolean;
}

export interface ComponentHealthDetail {
  status: "healthy" | "degraded" | "unavailable" | "running" | "warming" | "unknown";
  latencyMs?: number | null;
  scanning?: boolean;
  stale?: boolean;
  lastScannedAt?: string | null;
  fileCount?: number | null;
  message?: string | null;
  checkedAt?: string;
}

export interface AdapterHealth {
  status: ConnectionStatus;
  mode: AdapterMode;
  protocolVersion: string;
  endpointLabel: string | null;
  latencyMs: number | null;
  lastHandshakeAt: string | null;
  sse: "connected" | "disconnected" | "idle";
  message: string | null;
  capabilities: Capabilities;
  components?: Record<string, ComponentHealthDetail>;
}

export type VerificationState = "verified" | "unverified";

export type ProjectStatus = "active" | "paused" | "archived";

export interface ProjectSummary {
  id: string;
  name: string;
  status: ProjectStatus;
  verified: boolean;
  updatedAt: string;
}

export interface AgentSummary {
  id: string;
  name: string;
  role: string;
  status: "active" | "idle" | "offline";
  verified: boolean;
  lastSeenAt: string;
}

export type ActivityKind =
  | "work"
  | "change"
  | "knowledge"
  | "lesson"
  | "decision";

export interface ActivityItem {
  id: string;
  title: string;
  detail: string | null;
  kind: ActivityKind;
  verified: boolean;
  at: string;
  actor: string | null;
}

export type KnowledgeKind = "knowledge" | "lesson" | "decision" | "change";

export interface KnowledgeItem {
  id: string;
  kind: KnowledgeKind;
  title: string;
  summary: string;
  at: string;
  verified: boolean;
  source: string | null;
}

export interface BackupHealth {
  status: "healthy" | "warning" | "critical" | "unknown";
  lastRunAt: string | null;
  nextRunAt: string | null;
  sizeBytes: number | null;
  integrity: "verified" | "unverified" | "unknown";
}

export interface DayOverview {
  date: string;
  timezone: string;
  generatedAt: string;
  metrics: {
    projects: number;
    activeAgents: number;
    completed: number;
    dataAddedBytes: number;
    filesAdded: number;
  };
  projects: ProjectSummary[];
  agents: AgentSummary[];
  activity: {
    verified: ActivityItem[];
    unverified: ActivityItem[];
  };
  knowledge: KnowledgeItem[];
  storage: { usedBytes: number; totalBytes: number } | null;
  health: {
    connection: ConnectionStatus;
    backup: BackupHealth;
  };
}

export interface StorageCategory {
  id: string;
  name: string;
  bytes: number;
  fileCount: number;
  lastModifiedAt: string;
  verified: boolean;
}

export interface StorageSummary {
  usedBytes: number;
  totalBytes: number;
  freeBytes: number;
  categories: StorageCategory[];
  updatedAt: string;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  type: "file" | "directory";
  bytes: number | null;
  modifiedAt: string;
  checksum: string | null;
  verified: boolean;
}

export interface Breadcrumb {
  name: string;
  path: string;
}

export interface DirectoryListing {
  path: string;
  breadcrumbs: Breadcrumb[];
  entries: DirectoryEntry[];
  total: number;
  nextCursor: string | null;
  limit: number;
}

export type DirectorySort = "name" | "size" | "modified";
export type BackupSort = "created" | "size" | "files" | "status" | "integrity";
export type SortDirection = "asc" | "desc";

export interface Backup {
  id: string;
  createdAt: string;
  type: "scheduled" | "manual" | "pre-restore";
  bytes: number;
  fileCount: number;
  status: "completed" | "failed" | "running";
  integrity: "verified" | "unverified" | "unknown";
  checksum: string | null;
}

export interface BackupPage {
  items: Backup[];
  total: number;
  nextCursor: string | null;
}

export type JobStatus = "queued" | "running" | "completed" | "failed";

export interface IntegrityFinding {
  path: string;
  issue: string;
}

export interface IntegrityReport {
  scanned: number;
  mismatches: number;
  bytesChecked: number;
  findings: IntegrityFinding[];
}

export interface RestorePreview {
  backupId: string;
  createdAt: string;
  bytes: number;
  fileCount: number;
  sample: { path: string; bytes: number }[];
  conflicts: string[];
}

export interface RestoreResult {
  backupId: string;
  restoredFiles: number;
  bytes: number;
  completedAt: string;
  verified: boolean;
}

export interface Job<T> {
  id: string;
  kind: "integrity" | "restore";
  status: JobStatus;
  progress: number;
  startedAt: string;
  updatedAt: string;
  error: string | null;
  result: T | null;
}

export type BackupFrequency = "hourly" | "daily" | "weekly";

export interface BackupPolicy {
  frequency: BackupFrequency;
  retentionDays: number;
  keepLast: number;
  alertThresholdPct: number;
  updatedAt: string;
  version: number;
}

export interface Device {
  id: string;
  name: string;
  kind: "desktop" | "server" | "agent" | "mobile";
  status: "online" | "idle" | "offline" | "revoked";
  platform: string;
  version: string;
  createdAt: string;
  lastSeenAt: string;
}

export type PairingStatus = "waiting" | "claimed" | "expired" | "cancelled";

export interface PairingSession {
  id: string;
  code: string;
  createdAt: string;
  expiresAt: string;
  status: PairingStatus;
  device: Device | null;
}

export interface UnriftEvent {
  id: string;
  type:
    | "heartbeat"
    | "connection"
    | "backup.completed"
    | "integrity.completed"
    | "restore.completed"
    | "device.paired";
  at: string;
  payload: Record<string, unknown>;
}

export interface DownloadHandle {
  name: string;
  bytes: number;
  checksum: string;
  stream: ReadableStream<Uint8Array>;
}

export interface UnriftAdapter {
  readonly id: string;
  health(): Promise<AdapterHealth>;
  getOverview(date: string): Promise<DayOverview>;
  getStorageSummary(): Promise<StorageSummary>;
  listDirectory(input: {
    path: string;
    cursor?: string | null;
    limit?: number;
    search?: string;
    sort?: DirectorySort;
    direction?: SortDirection;
  }): Promise<DirectoryListing>;
  download(input: { path: string }): Promise<DownloadHandle>;
  listBackups(input?: {
    cursor?: string | null;
    limit?: number;
    sort?: BackupSort;
    direction?: SortDirection;
  }): Promise<BackupPage>;
  startIntegrityCheck(): Promise<Job<IntegrityReport>>;
  getJob<T = unknown>(id: string): Promise<Job<T>>;
  previewRestore(backupId: string): Promise<RestorePreview>;
  startRestore(input: {
    backupId: string;
    idempotencyKey: string;
  }): Promise<Job<RestoreResult>>;
  getPolicy(): Promise<BackupPolicy>;
  updatePolicy(
    input: Partial<Pick<BackupPolicy, "frequency" | "retentionDays" | "keepLast" | "alertThresholdPct">> & {
      version: number;
    },
  ): Promise<BackupPolicy>;
  listDevices(): Promise<Device[]>;
  revokeDevice(id: string): Promise<Device>;
  startPairing(): Promise<PairingSession>;
  getPairing(id: string): Promise<PairingSession>;
  cancelPairing(id: string): Promise<PairingSession>;
  subscribe(
    lastEventId?: string | null,
    signal?: AbortSignal,
  ): AsyncIterable<UnriftEvent>;
}

export type AdapterErrorCode =
  | "UNAVAILABLE"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "VALIDATION"
  | "RATE_LIMITED"
  | "PROTOCOL"
  | "INTERNAL";

export class AdapterError extends Error {
  readonly code: AdapterErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly details: unknown;

  constructor(
    code: AdapterErrorCode,
    message: string,
    options: { status?: number; retryable?: boolean; details?: unknown } = {},
  ) {
    super(message);
    this.name = "AdapterError";
    this.code = code;
    this.status = options.status ?? 500;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}
