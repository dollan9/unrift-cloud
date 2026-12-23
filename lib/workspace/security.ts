import { createHash } from "node:crypto";
import type { Principal } from "./types";
import { WorkspaceError } from "./types";

const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /(AUTH_TOTP_SECRET\s*=\s*)[A-Z2-7]{16,}/gi,
  /(UNRIFT_API_TOKEN\s*=\s*)[^\s"']{12,}/gi,
];

/** Redacts likely secrets before writing audit logs, handoffs, or channel previews. */
export function redactSecrets(input: string): string {
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (_match, prefix?: string) =>
      typeof prefix === "string" && (prefix.includes("Bearer") || prefix.includes("="))
        ? `${prefix}[REDACTED]`
        : "[REDACTED]",
    );
  }
  return out;
}

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || "item";
}

export function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export function estimateTokens(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Math.max(1, Math.ceil(text.length / 4));
}

export const OWNER_PRINCIPAL: Principal = {
  id: "owner",
  name: "Owner",
  role: "owner",
  allowedProjectIds: null,
  scopes: ["*"],
};

export function assertProjectAccess(principal: Principal, projectId: string | null): void {
  if (principal.allowedProjectIds === null) return;
  if (!projectId) {
    if (principal.role === "owner") return;
    throw new WorkspaceError("FORBIDDEN", "Global workspace access is not granted for this principal", 403);
  }
  if (!principal.allowedProjectIds.includes(projectId)) {
    throw new WorkspaceError(
      "FORBIDDEN",
      `Access denied for project ${projectId}`,
      403,
    );
  }
}

/** Protected credential grants and administration are owner-only. */
export function assertOwner(principal: Principal): void {
  if (principal.role !== "owner") {
    throw new WorkspaceError("FORBIDDEN", "Only the workspace owner may authorize or manage connections", 403);
  }
}

export function assertScope(principal: Principal, required: string): void {
  if (principal.scopes.includes("*") || principal.scopes.includes(required)) return;
  throw new WorkspaceError("FORBIDDEN", `Missing required scope: ${required}`, 403);
}

/** The raw feed is workspace-wide; project grants must use project.changes_since instead. */
export function assertWorkspaceSync(principal: Principal, mode: "read" | "write"): void {
  assertProjectAccess(principal, null);
  assertScope(principal, `sync:${mode}`);
  if (mode === "read") {
    // Bulk restore spans all content families. A custom sync scope alone is not a content grant.
    for (const scope of ["project:read","task:read","knowledge:read","memory:read","rules:read",
      "skills:read","databases:read","channels:read","continuity:read","files:read","automations:read","agent:read"])
      assertScope(principal, scope);
  }
}

/** Rejects path traversal attempts on relative/virtual paths. */
export function sanitizePathOrUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new WorkspaceError("VALIDATION", "Invalid path or URL", 400);
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.includes("..")) {
    throw new WorkspaceError("VALIDATION", "Path traversal ('..') is not allowed", 400);
  }
  return trimmed;
}
