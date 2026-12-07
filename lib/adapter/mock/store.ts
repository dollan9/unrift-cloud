import { createHash, randomUUID } from "node:crypto";
import {
  AdapterError,
  type ActivityItem,
  type AgentSummary,
  type Backup,
  type BackupPage,
  type BackupPolicy,
  type DayOverview,
  type Device,
  type DirectoryEntry,
  type DirectoryListing,
  type IntegrityReport,
  type Job,
  type KnowledgeItem,
  type PairingSession,
  type ProjectSummary,
  type RestorePreview,
  type RestoreResult,
  type StorageCategory,
  type StorageSummary,
  type UnriftEvent,
} from "../types";
import { dateKeyInZone } from "@/lib/format/time";

export const MOCK_TIMEZONE = "Europe/Stockholm";

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pick<T>(items: T[], random: () => number): T {
  return items[Math.floor(random() * items.length)]!;
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

const CATEGORY_RANGES: Record<string, [number, number]> = {
  projects: [2_000_000, 2_200_000_000],
  knowledge: [24_000, 380_000_000],
  media: [90_000_000, 5_800_000_000],
  exports: [60_000_000, 1_900_000_000],
  backups: [9_000_000_000, 38_000_000_000],
  system: [3_000, 32_000_000],
};

const CATEGORY_NAMES: Record<string, string> = {
  projects: "Projects",
  knowledge: "Knowledge",
  media: "Media",
  exports: "Exports",
  backups: "Backups",
  system: "System",
};

interface FileSpec {
  path: string;
  category: string;
}

const FILE_LAYOUT: { dir: string; category: string; files: string[] }[] = [
  {
    dir: "/Projects/Atlas Index",
    category: "projects",
    files: ["Scope.md", "Index manifest.json", "Research log.md", "Open questions.md"],
  },
  {
    dir: "/Projects/Atlas Index/research",
    category: "projects",
    files: [
      "Field study 01.md", "Field study 02.md", "Field study 03.md", "Field study 04.md",
      "Field study 05.md", "Field study 06.md", "Field study 07.md", "Field study 08.md",
    ],
  },
  {
    dir: "/Projects/Atlas Index/snapshots",
    category: "projects",
    files: [
      "snapshot-101.json", "snapshot-102.json", "snapshot-103.json", "snapshot-104.json",
      "snapshot-105.json", "snapshot-106.json", "snapshot-107.json", "snapshot-108.json",
      "snapshot-109.json", "snapshot-110.json",
    ],
  },
  {
    dir: "/Projects/Field Notes",
    category: "projects",
    files: ["Method.md", "Site list.csv", "Reading list.md"],
  },
  {
    dir: "/Projects/Field Notes/transcripts",
    category: "projects",
    files: [
      "Session 01.txt", "Session 02.txt", "Session 03.txt", "Session 04.txt",
      "Session 05.txt", "Session 06.txt", "Session 07.txt", "Session 08.txt", "Session 09.txt",
    ],
  },
  {
    dir: "/Projects/Ledger Sync",
    category: "projects",
    files: ["Reconciliation.md", "Schema.json", "Exception log.csv"],
  },
  {
    dir: "/Projects/Ledger Sync/exports",
    category: "projects",
    files: ["batch-01.csv", "batch-02.csv", "batch-03.csv", "batch-04.csv", "batch-05.csv", "batch-06.csv", "batch-07.csv"],
  },
  {
    dir: "/Projects/Quiet Library",
    category: "projects",
    files: ["Catalogue.md", "Acquisition list.csv"],
  },
  {
    dir: "/Projects/Quiet Library/covers",
    category: "projects",
    files: ["cover-01.jpg", "cover-02.jpg", "cover-03.jpg", "cover-04.jpg", "cover-05.jpg", "cover-06.jpg", "cover-07.jpg", "cover-08.jpg", "cover-09.jpg", "cover-10.jpg", "cover-11.jpg", "cover-12.jpg"],
  },
  {
    dir: "/Projects/Signal Garden",
    category: "projects",
    files: ["Notes.md", "Plan.md", "Signals.csv"],
  },
  {
    dir: "/Projects/Signal Garden/drafts",
    category: "projects",
    files: ["draft-01.md", "draft-02.md", "draft-03.md", "draft-04.md", "draft-05.md"],
  },
  {
    dir: "/Knowledge/Distilled",
    category: "knowledge",
    files: [
      "Stable identifiers.md", "Retry budgets.md", "Index freshness.md", "Checksum policy.md",
      "Conflict resolution.md", "Cold storage tiers.md", "Naming conventions.md", "Backup cadence.md",
      "Verification gates.md", "Search ranking notes.md", "Schema evolution.md", "Partial restores.md",
      "Audit trails.md", "Operator runbook.md",
    ],
  },
  {
    dir: "/Knowledge/Sources",
    category: "knowledge",
    files: [
      "paper-01.pdf", "paper-02.pdf", "paper-03.pdf", "paper-04.pdf", "paper-05.pdf",
      "paper-06.pdf", "paper-07.pdf", "paper-08.pdf", "paper-09.pdf", "paper-10.pdf",
      "paper-11.pdf", "paper-12.pdf",
    ],
  },
  {
    dir: "/Knowledge/Threads",
    category: "knowledge",
    files: ["Thread A.md", "Thread B.md", "Thread C.md", "Thread D.md", "Thread E.md", "Thread F.md"],
  },
  {
    dir: "/Knowledge/Glossary",
    category: "knowledge",
    files: ["Terms.md", "Aliases.md", "People.md", "Places.md"],
  },
  {
    dir: "/Media/Audio",
    category: "media",
    files: ["interview-01.wav", "interview-02.wav", "interview-03.wav", "interview-04.wav", "ambience-01.wav", "ambience-02.wav", "ambience-03.wav", "ambience-04.wav", "ambience-05.wav", "ambience-06.wav"],
  },
  {
    dir: "/Media/Recordings",
    category: "media",
    files: ["session-01.mp4", "session-02.mp4", "session-03.mp4", "session-04.mp4", "session-05.mp4", "session-06.mp4", "session-07.mp4", "session-08.mp4", "session-09.mp4"],
  },
  {
    dir: "/Media/Images",
    category: "media",
    files: Array.from({ length: 15 }, (_, i) => `plate-${String(i + 1).padStart(2, "0")}.png`),
  },
  {
    dir: "/Exports/2025-11",
    category: "exports",
    files: Array.from({ length: 8 }, (_, i) => `unrift-export-2025-11-${String(i + 1).padStart(2, "0")}.zip`),
  },
  {
    dir: "/Exports/2025-12",
    category: "exports",
    files: Array.from({ length: 6 }, (_, i) => `unrift-export-2025-12-${String(i + 1).padStart(2, "0")}.zip`),
  },
  {
    dir: "/Exports/adhoc",
    category: "exports",
    files: ["handoff-atlas.zip", "research-bundle.zip", "ledger-audit.zip"],
  },
  {
    dir: "/Backups/snapshots",
    category: "backups",
    files: Array.from({ length: 10 }, (_, i) => `unrift-snapshot-${String(i + 1).padStart(2, "0")}.tar.zst`),
  },
  {
    dir: "/Backups/manifests",
    category: "backups",
    files: ["manifest-01.json", "manifest-02.json", "manifest-03.json", "manifest-04.json"],
  },
  {
    dir: "/System/logs",
    category: "system",
    files: Array.from({ length: 10 }, (_, i) => `worker-${String(i + 1).padStart(2, "0")}.log`),
  },
  {
    dir: "/System/config",
    category: "system",
    files: ["adapter.json", "retention.json", "alerts.json", "schedule.json"],
  },
];

interface StoredFile {
  path: string;
  name: string;
  category: string;
  bytes: number;
  modifiedAt: string;
  checksum: string;
  verified: boolean;
  content: string;
}

const FILE_COUNT = FILE_LAYOUT.reduce((sum, dir) => sum + dir.files.length, 0);

function buildFiles(now: Date): StoredFile[] {
  let index = 0;
  const files: StoredFile[] = [];
  for (const group of FILE_LAYOUT) {
    for (const name of group.files) {
      const path = `${group.dir}/${name}`;
      const random = mulberry32(hashSeed(path));
      const [min, max] = CATEGORY_RANGES[group.category]!;
      const bytes = Math.round(min + random() * (max - min));
      let modifiedAt: Date;
      if (index < 3) {
        modifiedAt = new Date(now.getTime() - (index + 1) * 3600_000);
      } else if (index < 8) {
        modifiedAt = new Date(now.getTime() - (index - 2) * 86_400_000 - random() * 36_000_000);
      } else {
        modifiedAt = new Date(now.getTime() - (8 + random() * 110) * 86_400_000);
      }
      const content = [
        `Unrift mock object`,
        `path: ${path}`,
        `declared-bytes: ${bytes}`,
        `generated: ${modifiedAt.toISOString()}`,
        "This file is synthetic and exists only in the isolated test adapter.",
        ...Array.from({ length: 24 }, (_, line) => `checksum block ${String(line + 1).padStart(2, "0")} · ${sha256(`${path}:${line}`).slice(0, 32)}`),
      ].join("\n");
      const verified = !(group.category === "backups" && name.endsWith("04.tar.zst"));
      files.push({
        path,
        name,
        category: group.category,
        bytes,
        modifiedAt: modifiedAt.toISOString(),
        checksum: sha256(content),
        verified,
        content,
      });
      index += 1;
    }
  }
  return files;
}

interface StoredJob {
  id: string;
  kind: "integrity" | "restore";
  createdAt: number;
  durationMs: number;
  backupId?: string;
  finalized: boolean;
  result: IntegrityReport | RestoreResult | null;
  eventEmitted?: boolean;
}

const ACTIVITY_TITLES: { title: string; detail: string; kind: ActivityItem["kind"] }[] = [
  { title: "Rebuilt the Atlas index from source", detail: "412 records · schema v3", kind: "work" },
  { title: "Reconciled 214 ledger entries", detail: "2 exceptions routed for review", kind: "work" },
  { title: "Published weekly field notes", detail: "9 transcripts normalised", kind: "work" },
  { title: "Verified 38 archive checksums", detail: "0 mismatches in sampled set", kind: "work" },
  { title: "Closed migration batch 4", detail: "Quiet Library covers moved", kind: "work" },
  { title: "Updated project metadata", detail: "Owners, statuses and review dates", kind: "change" },
  { title: "Backfill queued by indexer-02", detail: "Awaiting checksum verification", kind: "work" },
  { title: "Taxonomy update proposed", detail: "12 labels renamed by agent", kind: "change" },
  { title: "Summarised research thread C", detail: "Draft ready for operator review", kind: "knowledge" },
  { title: "Import completed without verification", detail: "1,204 records · unverified", kind: "work" },
  { title: "Retention window adjusted", detail: "Backups now kept for 30 days", kind: "decision" },
  { title: "Cold storage tier reviewed", detail: "No action required this week", kind: "lesson" },
];

const KNOWLEDGE_ITEMS: { title: string; summary: string; kind: KnowledgeItem["kind"] }[] = [
  {
    title: "Stable identifiers should be derived, not stored",
    summary: "Deriving IDs from checksum + path removed an entire class of drift during re-indexing.",
    kind: "knowledge",
  },
  {
    title: "Checksum the object, never the manifest",
    summary: "Manifest checksums passed while two media objects had silently changed on disk.",
    kind: "lesson",
  },
  {
    title: "Keep restore previews read-only",
    summary: "Operators review a manifest before any write. No implicit conflict resolution.",
    kind: "decision",
  },
  {
    title: "Retention now runs on a 30-day window",
    summary: "Daily snapshots, 30-day retention, 14 kept regardless of age.",
    kind: "change",
  },
  {
    title: "Retries must carry a ceiling and jitter",
    summary: "Three attempts with exponential backoff keeps a degraded backend from amplifying load.",
    kind: "lesson",
  },
  {
    title: "Separate verified from inferred facts",
    summary: "The panel should never blend operator-verified work with agent claims.",
    kind: "decision",
  },
];

const PROJECTS: ProjectSummary[] = [
  { id: "prj_atlas", name: "Atlas Index", status: "active", verified: true, updatedAt: "" },
  { id: "prj_notes", name: "Field Notes", status: "active", verified: true, updatedAt: "" },
  { id: "prj_ledger", name: "Ledger Sync", status: "active", verified: true, updatedAt: "" },
  { id: "prj_library", name: "Quiet Library", status: "active", verified: true, updatedAt: "" },
  { id: "prj_signal", name: "Signal Garden", status: "paused", verified: false, updatedAt: "" },
  { id: "prj_archive", name: "Archive Move", status: "archived", verified: true, updatedAt: "" },
  { id: "prj_index", name: "Index Rebuild", status: "active", verified: true, updatedAt: "" },
  { id: "prj_audit", name: "Checksum Audit", status: "paused", verified: false, updatedAt: "" },
];

const AGENTS: AgentSummary[] = [
  { id: "agt_indexer", name: "indexer-02", role: "Index builder", status: "active", verified: true, lastSeenAt: "" },
  { id: "agt_archivist", name: "archivist-01", role: "Archive worker", status: "active", verified: true, lastSeenAt: "" },
  { id: "agt_ledger", name: "ledger-sync", role: "Reconciliation", status: "active", verified: true, lastSeenAt: "" },
  { id: "agt_notes", name: "note-taker", role: "Transcription", status: "idle", verified: true, lastSeenAt: "" },
  { id: "agt_audit", name: "audit-probe", role: "Integrity probe", status: "idle", verified: false, lastSeenAt: "" },
  { id: "agt_legacy", name: "legacy-import", role: "One-off importer", status: "offline", verified: false, lastSeenAt: "" },
];

export class MockStore {
  readonly now: Date;
  readonly files: StoredFile[];
  private readonly fileByPath: Map<string, StoredFile>;
  private readonly dirs: Set<string>;
  private readonly backups: Backup[];
  private readonly devices: Device[];
  private readonly pairings: Map<string, PairingSession & { claimAt: number }>;
  private readonly jobs: Map<string, StoredJob>;
  private readonly idempotency: Map<string, { jobId: string; backupId: string }>;
  private readonly eventLog: UnriftEvent[];
  private policy: BackupPolicy;

  constructor(options: { now?: Date } = {}) {
    this.now = options.now ?? new Date();
    this.files = buildFiles(this.now);
    this.fileByPath = new Map(this.files.map((file) => [file.path, file]));
    this.dirs = new Set(["/"]);
    for (const file of this.files) {
      const parts = file.path.split("/").filter(Boolean);
      let current = "";
      for (const part of parts.slice(0, -1)) {
        current += `/${part}`;
        this.dirs.add(current);
      }
    }

    this.backups = this.buildBackups();
    this.devices = [
      {
        id: "dev_studio",
        name: "Studio Mac",
        kind: "desktop",
        status: "online",
        platform: "macOS 15.6",
        version: "1.4.2",
        createdAt: new Date(this.now.getTime() - 92 * 86_400_000).toISOString(),
        lastSeenAt: new Date(this.now.getTime() - 4 * 60_000).toISOString(),
      },
      {
        id: "dev_atlas",
        name: "Atlas worker",
        kind: "agent",
        status: "idle",
        platform: "Linux · x64",
        version: "1.4.1",
        createdAt: new Date(this.now.getTime() - 61 * 86_400_000).toISOString(),
        lastSeenAt: new Date(this.now.getTime() - 38 * 60_000).toISOString(),
      },
      {
        id: "dev_nas",
        name: "Archive NAS",
        kind: "server",
        status: "offline",
        platform: "TrueNAS SCALE",
        version: "1.3.9",
        createdAt: new Date(this.now.getTime() - 210 * 86_400_000).toISOString(),
        lastSeenAt: new Date(this.now.getTime() - 26 * 3600_000).toISOString(),
      },
    ];
    this.pairings = new Map();
    this.jobs = new Map();
    this.idempotency = new Map();
    this.eventLog = [];
    this.policy = {
      frequency: "daily",
      retentionDays: 30,
      keepLast: 14,
      alertThresholdPct: 85,
      updatedAt: new Date(this.now.getTime() - 12 * 86_400_000).toISOString(),
      version: 3,
    };
  }

  private buildBackups(): Backup[] {
    const types: Backup["type"][] = ["scheduled", "scheduled", "scheduled", "manual", "scheduled", "scheduled", "scheduled", "manual", "scheduled"];
    return types.map((type, index) => {
      const created = new Date(this.now.getTime() - (index * 26 + 4) * 3600_000);
      const size = 18_000_000_000 + index * 1_340_000_000;
      const failed = index === 5;
      return {
        id: `bk_${created.toISOString().replace(/[-:T]/g, "").slice(0, 12)}_${index}`,
        createdAt: created.toISOString(),
        type,
        bytes: size,
        fileCount: 160 + index * 3,
        status: failed ? "failed" : "completed",
        integrity: failed ? "unknown" : index === 2 ? "unverified" : "verified",
        checksum: sha256(`backup:${index}`),
      };
    });
  }

  getEventLog(): UnriftEvent[] {
    return this.eventLog.slice(-40);
  }

  private emit(type: UnriftEvent["type"], payload: Record<string, unknown>) {
    this.eventLog.push({
      id: randomUUID(),
      type,
      at: new Date().toISOString(),
      payload,
    });
    if (this.eventLog.length > 60) this.eventLog.shift();
  }

  getStorageSummary(): StorageSummary {
    const totalBytes = 2 * 1024 ** 4;
    const usedBytes = this.files.reduce((sum, file) => sum + file.bytes, 0);
    const byCategory = new Map<string, { bytes: number; count: number; last: number; verified: boolean }>();
    for (const file of this.files) {
      const entry = byCategory.get(file.category) ?? { bytes: 0, count: 0, last: 0, verified: true };
      entry.bytes += file.bytes;
      entry.count += 1;
      entry.last = Math.max(entry.last, new Date(file.modifiedAt).getTime());
      entry.verified = entry.verified && file.verified;
      byCategory.set(file.category, entry);
    }
    const categories: StorageCategory[] = [...byCategory.entries()]
      .map(([id, entry]) => ({
        id,
        name: CATEGORY_NAMES[id] ?? id,
        bytes: entry.bytes,
        fileCount: entry.count,
        lastModifiedAt: new Date(entry.last).toISOString(),
        verified: entry.verified,
      }))
      .sort((a, b) => b.bytes - a.bytes);
    return {
      usedBytes,
      totalBytes,
      freeBytes: totalBytes - usedBytes,
      categories,
      updatedAt: this.now.toISOString(),
    };
  }

  private normalisePath(path: string): string {
    const trimmed = `/${path}`.replace(/\/+/g, "/").replace(/\/$/, "");
    if (trimmed.includes("..")) {
      throw new AdapterError("VALIDATION", "Path traversal is not allowed", { status: 400 });
    }
    return trimmed || "/";
  }

  private childEntries(path: string): DirectoryEntry[] {
    const parent = path === "/" ? "" : path;
    const prefix = `${parent}/`;
    const entries: DirectoryEntry[] = [];
    const seenDirs = new Set<string>();

    for (const dir of this.dirs) {
      if (dir === path || dir === "/") continue;
      if (!dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      const fullPath = `${prefix}${rest}`;
      if (seenDirs.has(fullPath)) continue;
      seenDirs.add(fullPath);
      const children = this.files.filter((file) => file.path.startsWith(`${fullPath}/`));
      entries.push({
        name: rest,
        path: fullPath,
        type: "directory",
        bytes: children.reduce((sum, file) => sum + file.bytes, 0),
        modifiedAt: new Date(Math.max(...children.map((file) => new Date(file.modifiedAt).getTime()), 0)).toISOString(),
        checksum: null,
        verified: children.every((file) => file.verified),
      });
    }

    if (path === "/") return entries;

    for (const file of this.files) {
      if (file.path.slice(0, file.path.lastIndexOf("/")) !== path) continue;
      entries.push({
        name: file.name,
        path: file.path,
        type: "file",
        bytes: file.bytes,
        modifiedAt: file.modifiedAt,
        checksum: file.checksum,
        verified: file.verified,
      });
    }
    return entries;
  }

  listDirectory(input: {
    path: string;
    cursor?: string | null;
    limit?: number;
    search?: string;
    sort?: "name" | "size" | "modified";
    direction?: "asc" | "desc";
  }): DirectoryListing {
    const path = this.normalisePath(input.path || "/");
    if (path !== "/" && !this.dirs.has(path)) {
      throw new AdapterError("NOT_FOUND", "Folder not found", { status: 404 });
    }
    const limit = Math.min(100, Math.max(1, input.limit ?? 25));
    let entries = this.childEntries(path);
    if (input.search?.trim()) {
      const needle = input.search.trim().toLowerCase();
      entries = entries.filter((entry) => entry.name.toLowerCase().includes(needle));
    }
    const sort = input.sort ?? "name";
    const direction = input.direction ?? (sort === "name" ? "asc" : "desc");
    const factor = direction === "asc" ? 1 : -1;
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
      let compared = 0;
      if (sort === "size") compared = (a.bytes ?? 0) - (b.bytes ?? 0);
      else if (sort === "modified") compared = a.modifiedAt.localeCompare(b.modifiedAt);
      else compared = a.name.localeCompare(b.name, "en");
      if (compared !== 0) return compared * factor;
      return a.name.localeCompare(b.name, "en");
    });
    let offset = 0;
    if (input.cursor) {
      const decoded = Buffer.from(input.cursor, "base64url").toString("utf8");
      const match = /^offset:(\d+)$/.exec(decoded);
      if (!match) throw new AdapterError("VALIDATION", "Invalid cursor", { status: 400 });
      offset = Number(match[1]);
    }
    const page = entries.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const breadcrumbs = [{ name: "Storage", path: "/" }];
    if (path !== "/") {
      let current = "";
      for (const segment of path.split("/").filter(Boolean)) {
        current += `/${segment}`;
        breadcrumbs.push({ name: segment, path: current });
      }
    }
    return {
      path,
      breadcrumbs,
      entries: page,
      total: entries.length,
      nextCursor: nextOffset < entries.length ? Buffer.from(`offset:${nextOffset}`).toString("base64url") : null,
      limit,
    };
  }

  download(pathInput: string): { name: string; bytes: number; checksum: string; content: string } {
    const path = this.normalisePath(pathInput);
    const file = this.fileByPath.get(path);
    if (!file) throw new AdapterError("NOT_FOUND", "File not found", { status: 404 });
    return {
      name: file.name,
      bytes: Buffer.byteLength(file.content),
      checksum: file.checksum,
      content: file.content,
    };
  }

  getBackups(input: {
    cursor?: string | null;
    limit?: number;
    sort?: "created" | "size" | "files" | "status" | "integrity";
    direction?: "asc" | "desc";
  } = {}): BackupPage {
    const limit = Math.min(100, Math.max(1, input.limit ?? 10));
    const sort = input.sort ?? "created";
    const factor = (input.direction ?? (sort === "created" ? "desc" : "asc")) === "asc" ? 1 : -1;
    const ordered = [...this.backups].sort((a, b) => {
      let compared = 0;
      if (sort === "size") compared = a.bytes - b.bytes;
      else if (sort === "files") compared = a.fileCount - b.fileCount;
      else if (sort === "status") compared = a.status.localeCompare(b.status);
      else if (sort === "integrity") compared = a.integrity.localeCompare(b.integrity);
      else compared = a.createdAt.localeCompare(b.createdAt);
      if (compared !== 0) return compared * factor;
      return b.createdAt.localeCompare(a.createdAt);
    });
    let offset = 0;
    if (input.cursor) {
      const decoded = Buffer.from(input.cursor, "base64url").toString("utf8");
      const match = /^offset:(\d+)$/.exec(decoded);
      if (!match) throw new AdapterError("VALIDATION", "Invalid cursor", { status: 400 });
      offset = Number(match[1]);
    }
    const items = ordered.slice(offset, offset + limit);
    const next = offset + items.length;
    return {
      items,
      total: ordered.length,
      nextCursor: next < ordered.length ? Buffer.from(`offset:${next}`).toString("base64url") : null,
    };
  }

  getBackupById(id: string): Backup {
    const backup = this.backups.find((item) => item.id === id);
    if (!backup) throw new AdapterError("NOT_FOUND", "Backup not found", { status: 404 });
    return backup;
  }

  getPolicy(): BackupPolicy {
    return { ...this.policy };
  }

  updatePolicy(input: Partial<BackupPolicy> & { version: number }): BackupPolicy {
    if (input.version !== this.policy.version) {
      throw new AdapterError("CONFLICT", "The policy was changed by another session", {
        status: 409,
        details: { currentVersion: this.policy.version },
      });
    }
    if (input.frequency !== undefined && !["hourly", "daily", "weekly"].includes(input.frequency)) {
      throw new AdapterError("VALIDATION", "Unsupported frequency", { status: 400 });
    }
    if (input.retentionDays !== undefined && (input.retentionDays < 1 || input.retentionDays > 365)) {
      throw new AdapterError("VALIDATION", "Retention must be between 1 and 365 days", { status: 400 });
    }
    if (input.keepLast !== undefined && (input.keepLast < 1 || input.keepLast > 365)) {
      throw new AdapterError("VALIDATION", "Keep-last must be between 1 and 365 snapshots", { status: 400 });
    }
    if (input.alertThresholdPct !== undefined && (input.alertThresholdPct < 50 || input.alertThresholdPct > 99)) {
      throw new AdapterError("VALIDATION", "Alert threshold must be between 50% and 99%", { status: 400 });
    }
    this.policy = {
      ...this.policy,
      ...input,
      updatedAt: new Date().toISOString(),
      version: this.policy.version + 1,
    };
    this.emit("connection", { action: "policy.updated", version: this.policy.version });
    return this.getPolicy();
  }

  listDevices(): Device[] {
    return this.devices.map((device) => ({ ...device }));
  }

  revokeDevice(id: string): Device {
    const device = this.devices.find((item) => item.id === id);
    if (!device) throw new AdapterError("NOT_FOUND", "Device not found", { status: 404 });
    device.status = "revoked";
    return { ...device };
  }

  startPairing(): PairingSession {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint8Array(8);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    const raw = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    const id = randomUUID();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + 10 * 60_000);
    const session: PairingSession & { claimAt: number } = {
      id,
      code,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      status: "waiting",
      device: null,
      claimAt: createdAt.getTime() + 7000,
    };
    this.pairings.set(id, session);
    return this.pairingView(session);
  }

  private pairingView(session: PairingSession & { claimAt: number }): PairingSession {
    const now = Date.now();
    if (session.status === "waiting") {
      if (now > new Date(session.expiresAt).getTime()) {
        session.status = "expired";
      } else if (now >= session.claimAt) {
        const device: Device = {
          id: `dev_${randomUUID().slice(0, 8)}`,
          name: "Unrift Desktop",
          kind: "desktop",
          status: "online",
          platform: "macOS · arm64",
          version: "1.4.2",
          createdAt: new Date().toISOString(),
          lastSeenAt: new Date().toISOString(),
        };
        this.devices.push(device);
        session.status = "claimed";
        session.device = device;
        this.emit("device.paired", { deviceId: device.id, name: device.name });
      }
    }
    const { claimAt: _claimAt, ...view } = session;
    return { ...view, device: view.device ? { ...view.device } : null };
  }

  getPairing(id: string): PairingSession {
    const session = this.pairings.get(id);
    if (!session) throw new AdapterError("NOT_FOUND", "Pairing session not found", { status: 404 });
    return this.pairingView(session);
  }

  cancelPairing(id: string): PairingSession {
    const session = this.pairings.get(id);
    if (!session) throw new AdapterError("NOT_FOUND", "Pairing session not found", { status: 404 });
    if (session.status === "waiting") session.status = "cancelled";
    return this.pairingView(session);
  }

  private createJob(kind: "integrity" | "restore", durationMs: number, backupId?: string): StoredJob {
    if (kind === "restore") {
      for (const job of this.jobs.values()) {
        if (job.kind === "restore" && !job.finalized) {
          throw new AdapterError("CONFLICT", "A restore is already in progress", { status: 409 });
        }
      }
    }
    const job: StoredJob = {
      id: randomUUID(),
      kind,
      createdAt: Date.now(),
      durationMs,
      backupId,
      finalized: false,
      result: null,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  private jobView<T>(job: StoredJob): Job<T> {
    const elapsed = Date.now() - job.createdAt;
    const progress = job.finalized ? 100 : Math.min(99, Math.round((elapsed / job.durationMs) * 100));
    if (!job.finalized && elapsed >= job.durationMs) {
      job.finalized = true;
      job.result =
        job.kind === "integrity"
          ? this.integrityResult()
          : this.restoreResult(job.backupId ?? "");
      if (!job.eventEmitted) {
        job.eventEmitted = true;
        this.emit(job.kind === "integrity" ? "integrity.completed" : "restore.completed", {
          jobId: job.id,
          status: "completed",
        });
      }
    }
    return {
      id: job.id,
      kind: job.kind,
      status: job.finalized ? "completed" : elapsed < 800 ? "queued" : "running",
      progress: job.finalized ? 100 : progress,
      startedAt: new Date(job.createdAt).toISOString(),
      updatedAt: new Date().toISOString(),
      error: null,
      result: (job.finalized ? job.result : null) as T | null,
    };
  }

  private integrityResult(): IntegrityReport {
    const unverified = this.files.filter((file) => !file.verified);
    return {
      scanned: this.files.length,
      mismatches: unverified.length,
      bytesChecked: this.files.reduce((sum, file) => sum + file.bytes, 0),
      findings: unverified.map((file) => ({
        path: file.path,
        issue: "Checksum does not match the last verified manifest",
      })),
    };
  }

  private restoreResult(backupId: string): RestoreResult {
    const backup = this.getBackupById(backupId);
    return {
      backupId,
      restoredFiles: backup.fileCount,
      bytes: backup.bytes,
      completedAt: new Date().toISOString(),
      verified: true,
    };
  }

  startIntegrityCheck(): Job<IntegrityReport> {
    const job = this.createJob("integrity", 8500);
    return this.jobView(job);
  }

  getJob<T>(id: string): Job<T> {
    const job = this.jobs.get(id);
    if (!job) throw new AdapterError("NOT_FOUND", "Job not found", { status: 404 });
    return this.jobView<T>(job);
  }

  previewRestore(backupId: string): RestorePreview {
    const backup = this.getBackupById(backupId);
    const sample = this.files.slice(0, 6).map((file) => ({ path: file.path, bytes: file.bytes }));
    const conflicts = this.files
      .filter((file) => new Date(file.modifiedAt) > new Date(backup.createdAt))
      .slice(0, 3)
      .map((file) => file.path);
    return {
      backupId,
      createdAt: backup.createdAt,
      bytes: backup.bytes,
      fileCount: backup.fileCount,
      sample,
      conflicts,
    };
  }

  startRestore(input: { backupId: string; idempotencyKey: string }): Job<RestoreResult> {
    if (!input.idempotencyKey) {
      throw new AdapterError("VALIDATION", "Idempotency-Key is required", { status: 400 });
    }
    const existing = this.idempotency.get(input.idempotencyKey);
    if (existing) {
      if (existing.backupId !== input.backupId) {
        throw new AdapterError("CONFLICT", "Idempotency key reused with a different backup", { status: 409 });
      }
      return this.getJob<RestoreResult>(existing.jobId);
    }
    this.getBackupById(input.backupId);
    const job = this.createJob("restore", 10_000, input.backupId);
    this.idempotency.set(input.idempotencyKey, { jobId: job.id, backupId: input.backupId });
    return this.jobView<RestoreResult>(job);
  }

  getOverview(date: string): DayOverview {
    const random = mulberry32(hashSeed(`overview:${date}`));
    const today = dateKeyInZone(this.now, MOCK_TIMEZONE);
    const isToday = date === today;
    const [year, month, day] = date.split("-").map(Number);
    const base = Date.UTC(year, month - 1, day, 7, 30);

    const count = isToday ? 8 : random() < 0.22 ? 0 : 3 + Math.floor(random() * 5);
    const verifiedCount = isToday ? 5 : Math.max(0, Math.round(count * (0.55 + random() * 0.25)));
    const activity: ActivityItem[] = [];
    const chosen = new Set<number>();
    for (let i = 0; i < count; i += 1) {
      let index = Math.floor(random() * ACTIVITY_TITLES.length);
      while (chosen.has(index)) index = (index + 1) % ACTIVITY_TITLES.length;
      chosen.add(index);
      const template = ACTIVITY_TITLES[index]!;
      activity.push({
        id: `act_${date}_${i}`,
        title: template.title,
        detail: template.detail,
        kind: template.kind,
        verified: i < verifiedCount,
        at: new Date(base - (i * 47 + Math.floor(random() * 25)) * 60_000).toISOString(),
        actor: pick(["indexer-02", "archivist-01", "operator", "ledger-sync"], random),
      });
    }
    activity.sort((a, b) => b.at.localeCompare(a.at));

    const knowledgeCount = isToday ? 5 : count === 0 ? 0 : 1 + Math.floor(random() * 4);
    const knowledge: KnowledgeItem[] = [];
    const knowledgeSeen = new Set<number>();
    for (let i = 0; i < knowledgeCount; i += 1) {
      let index = Math.floor(random() * KNOWLEDGE_ITEMS.length);
      while (knowledgeSeen.has(index)) index = (index + 1) % KNOWLEDGE_ITEMS.length;
      knowledgeSeen.add(index);
      const template = KNOWLEDGE_ITEMS[index]!;
      knowledge.push({
        id: `kn_${date}_${i}`,
        kind: template.kind,
        title: template.title,
        summary: template.summary,
        verified: i < Math.max(1, knowledgeCount - 1),
        at: new Date(base - (i * 95 + 40) * 60_000).toISOString(),
        source: pick(["Atlas Index", "Operator note", "Agent review", "Backup audit"], random),
      });
    }

    const dataAdded = this.files.filter(
      (file) => dateKeyInZone(new Date(file.modifiedAt), MOCK_TIMEZONE) === date,
    );
    const storage = this.getStorageSummary();
    const latestBackup = this.backups[0]!;

    return {
      date,
      timezone: MOCK_TIMEZONE,
      generatedAt: new Date().toISOString(),
      metrics: {
        projects: PROJECTS.length,
        activeAgents: AGENTS.filter((agent) => agent.status === "active").length,
        completed: activity.filter((item) => item.verified && item.kind === "work").length,
        dataAddedBytes: dataAdded.reduce((sum, file) => sum + file.bytes, 0),
        filesAdded: dataAdded.length,
      },
      projects: PROJECTS.map((project, index) => ({
        ...project,
        updatedAt: new Date(this.now.getTime() - index * 26 * 3600_000).toISOString(),
      })),
      agents: AGENTS.map((agent, index) => ({
        ...agent,
        lastSeenAt: new Date(this.now.getTime() - (index + 1) * 7 * 60_000).toISOString(),
      })),
      activity: {
        verified: activity.filter((item) => item.verified),
        unverified: activity.filter((item) => !item.verified),
      },
      knowledge,
      storage: { usedBytes: storage.usedBytes, totalBytes: storage.totalBytes },
      health: {
        connection: "connected",
        backup: {
          status: latestBackup.status === "completed" ? "healthy" : "warning",
          lastRunAt: latestBackup.createdAt,
          nextRunAt: new Date(new Date(latestBackup.createdAt).getTime() + 86_400_000).toISOString(),
          sizeBytes: latestBackup.bytes,
          integrity: latestBackup.integrity,
        },
      },
    };
  }

  stats() {
    return {
      files: this.files.length,
      directories: this.dirs.size,
      expectedFileCount: FILE_COUNT,
    };
  }
}
