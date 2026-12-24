import type { IntelligenceItem } from "@/lib/workspace/types";
import type { ArtifactOrigin, DistributionPolicy, SkillMetadata } from "./types";

const CREATED_ORIGINS = new Set<ArtifactOrigin>(["manual", "ai_created", "modified_third_party"]);

export function isCreatedOrigin(origin: ArtifactOrigin): boolean {
  return CREATED_ORIGINS.has(origin);
}

/** Deterministic non-cryptographic FNV-1a hex fingerprint for browser-safe display/diff fallback. */
export function sha256Content(text: string): string {
  const input = text ?? "";
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/** Rejects unsafe URLs (javascript:, data:, local file traversal). */
export function sanitizeSourceUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("..")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Rejects path traversal in package refs or local identifiers. */
export function sanitizePackageRef(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("..") || trimmed.startsWith("/") || trimmed.includes("\\")) return null;
  return trimmed.slice(0, 240);
}

/**
 * Strips YAML front matter and Markdown syntax to derive a concise 1-2 sentence human display summary
 * WITHOUT modifying the canonical operational content stored for AI consumption.
 */
export function deriveShortSummary(content: string, fallback = "Reusable operational skill for connected assistants."): string {
  if (!content || !content.trim()) return fallback;
  let cleaned = content.trim();
  // Strip leading YAML front matter if present
  if (cleaned.startsWith("---")) {
    const end = cleaned.indexOf("---", 3);
    if (end !== -1) {
      const fm = cleaned.slice(3, end);
      const descMatch = fm.match(/^description:\s*(.+)$/im);
      if (descMatch?.[1]) {
        const d = descMatch[1].replace(/^["']|["']$/g, "").trim();
        if (d.length >= 10) return truncateSentence(d, 160);
      }
      cleaned = cleaned.slice(end + 3).trim();
    }
  }
  // Remove fenced code blocks, headings, markdown links, emphasis, list markers
  cleaned = cleaned
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#+\s+.*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#~]+/g, " ")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return fallback;
  return truncateSentence(cleaned, 165);
}

function truncateSentence(text: string, maxLen: number): string {
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const firstTwo = sentences.slice(0, 2).join(" ");
  const candidate = firstTwo || text;
  if (candidate.length <= maxLen) return candidate;
  return `${candidate.slice(0, maxLen - 1).trimEnd()}…`;
}

/** Parse YAML frontmatter fields safely (no eval, no external dependency). */
export function parseSkillFrontMatter(rawContent: string): {
  title?: string;
  description?: string;
  version?: string;
  author?: string;
  category?: string;
  body: string;
} {
  const trimmed = rawContent.trim();
  if (!trimmed.startsWith("---")) return { body: trimmed };
  const end = trimmed.indexOf("---", 3);
  if (end === -1) return { body: trimmed };
  const fm = trimmed.slice(3, end);
  const body = trimmed.slice(end + 3).trim();
  const read = (key: string) => {
    const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, "im"));
    return m?.[1]?.replace(/^["']|["']$/g, "").trim() || undefined;
  };
  return {
    title: read("name") ?? read("title"),
    description: read("description"),
    version: read("version"),
    author: read("author"),
    category: read("category"),
    body,
  };
}

/**
 * Extracts structured SkillMetadata from an existing canonical IntelligenceItem.
 * Supports legacy records gracefully without migrating or losing raw operational instructions.
 */
export function extractSkillMetadata(item: IntelligenceItem): SkillMetadata {
  const raw = item as IntelligenceItem & { metadata?: Record<string, unknown> };
  const m = (raw.metadata ?? {}) as Record<string, unknown>;
  const prov = (item.provenance || "").toLowerCase();

  let origin: ArtifactOrigin = "imported";
  if (
    m.origin === "manual" ||
    m.origin === "ai_created" ||
    m.origin === "unrift_official" ||
    m.origin === "imported" ||
    m.origin === "third_party" ||
    m.origin === "modified_third_party"
  ) {
    origin = m.origin;
  } else if (prov === "manual" || prov === "owner" || prov === "user" || prov === "human") {
    origin = "manual";
  } else if (prov.startsWith("agent:") || prov === "ai_created") {
    origin = "ai_created";
  } else if (prov === "unrift" || prov === "unrift_official" || prov === "system") {
    origin = "unrift_official";
  }

  const distRaw = (m.distribution ?? {}) as Partial<DistributionPolicy>;
  const distribution: DistributionPolicy = {
    scope: distRaw.scope ?? "all_coding_ais",
    assignedHosts: Array.isArray(distRaw.assignedHosts) ? distRaw.assignedHosts.map(String) : [],
    projectIds: Array.isArray(distRaw.projectIds) ? distRaw.projectIds.map(String) : undefined,
    requireApprovalForExecution: Boolean(distRaw.requireApprovalForExecution),
  };

  const explicitDesc =
    typeof m.shortDescription === "string" && m.shortDescription.trim()
      ? m.shortDescription.trim()
      : item.summary && item.summary.trim() && item.summary.trim().length < 220
        ? item.summary.trim()
        : "";

  return {
    shortDescription: explicitDesc || deriveShortSummary(item.content),
    origin,
    author: typeof m.author === "string" && m.author.trim() ? m.author.trim() : item.provenance || "UNRIFT Library",
    sourceUrl: sanitizeSourceUrl(m.sourceUrl),
    creatorIdentity: typeof m.creatorIdentity === "string" ? m.creatorIdentity : isCreatedOrigin(origin) ? item.provenance || "Owner" : null,
    version: typeof m.version === "string" && m.version.trim() ? m.version.trim() : `v${item.version ?? 1}`,
    category: typeof m.category === "string" && m.category.trim() ? m.category.trim() : item.tags[0] || "General",
    enabled: typeof m.enabled === "boolean" ? m.enabled : item.verification !== "superseded",
    compatibility: Array.isArray(m.compatibility) ? m.compatibility.map(String) : ["cursor", "claude-code", "codex", "qoder", "antigravity", "gemini-cli"],
    dependencies: Array.isArray(m.dependencies) ? m.dependencies.map(String) : [],
    associatedPluginIds: Array.isArray(m.associatedPluginIds) ? m.associatedPluginIds.map(String) : [],
    distribution,
    contentHash: typeof m.contentHash === "string" && m.contentHash ? m.contentHash : sha256Content(item.content),
  };
}

export const ORIGIN_LABELS: Record<ArtifactOrigin, string> = {
  manual: "Manual",
  ai_created: "AI-created",
  unrift_official: "UNRIFT",
  imported: "Imported",
  third_party: "Third-party",
  modified_third_party: "Modified",
};
