import { randomBytes } from "node:crypto";
import { decryptCredentials, encryptCredentials } from "@/lib/connect/crypto";
import { pgQuery } from "@/lib/storage/pg";
import { WorkspaceError } from "@/lib/workspace/types";

/**
 * Secrets Vault store — owner-only API keys / tokens / passwords.
 *
 * Security invariants:
 * - Values are stored only as AES-256-GCM envelopes (lib/connect/crypto),
 *   AAD-bound to `${workspaceId}:secret:${id}`.
 * - List/metadata responses never contain the encrypted or plaintext value.
 * - Plaintext leaves this module only from revealSecret(), which the API
 *   layer exposes exclusively to the owner's session (never agents/gateway).
 * - Secret values are never logged or embedded in error messages.
 */

export const SECRETS_WORKSPACE_ID = "ws_default";

export const SECRET_KINDS = ["api_key", "token", "password", "other"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

export interface SecretMetadata {
  id: string;
  name: string;
  kind: SecretKind;
  endpoint: string | null;
  notes: string | null;
  expiresAt: string | null;
  lastRevealedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SecretInput {
  name: string;
  kind: SecretKind;
  value?: string;
  endpoint: string | null;
  notes: string | null;
  expiresAt: string | null;
}

const LIMITS = { name: 120, value: 8192, endpoint: 2048, notes: 2000 } as const;

function invalid(message: string): WorkspaceError {
  return new WorkspaceError("VALIDATION", message, 400);
}

function optionalText(
  raw: unknown,
  field: string,
  max: number,
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw invalid(`${field} must be a string`);
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw invalid(`${field} is too long (max ${max} characters)`);
  return trimmed;
}

/**
 * Validates and normalizes create/update input. Throws WorkspaceError(400)
 * with a message that never echoes the secret value.
 */
export function validateSecretInput(
  body: Record<string, unknown>,
  opts: { requireValue: boolean },
): SecretInput {
  const name = optionalText(body.name, "name", LIMITS.name);
  if (!name) throw invalid("name is required");

  let kind: SecretKind = "api_key";
  if (body.kind !== undefined && body.kind !== null && body.kind !== "") {
    if (!SECRET_KINDS.includes(body.kind as SecretKind)) {
      throw invalid(`kind must be one of: ${SECRET_KINDS.join(", ")}`);
    }
    kind = body.kind as SecretKind;
  }

  let value: string | undefined;
  if (body.value !== undefined && body.value !== null && body.value !== "") {
    if (typeof body.value !== "string") throw invalid("value must be a string");
    if (body.value.length > LIMITS.value) {
      throw invalid(`value is too long (max ${LIMITS.value} characters)`);
    }
    value = body.value;
  }
  if (opts.requireValue && !value) throw invalid("value is required");

  const endpoint = optionalText(body.endpoint, "endpoint", LIMITS.endpoint);
  if (endpoint) {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw invalid("endpoint must be a valid URL");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw invalid("endpoint must be an http(s) URL");
    }
    if (url.username || url.password) {
      throw invalid("endpoint must not contain credentials — store them as the secret value instead");
    }
  }

  const notes = optionalText(body.notes, "notes", LIMITS.notes);

  let expiresAt: string | null = null;
  const rawExpiry = optionalText(body.expiresAt, "expiresAt", 64);
  if (rawExpiry) {
    const parsed = new Date(rawExpiry);
    if (Number.isNaN(parsed.getTime())) throw invalid("expiresAt must be a valid date");
    expiresAt = parsed.toISOString();
  }

  return { name, kind, value, endpoint, notes, expiresAt };
}

function aad(workspaceId: string, id: string): string {
  return `${workspaceId}:secret:${id}`;
}

export function encryptSecretValue(workspaceId: string, id: string, value: string): string {
  return encryptCredentials({ value }, aad(workspaceId, id));
}

export function decryptSecretValue(workspaceId: string, id: string, envelope: string): string {
  const payload = decryptCredentials<{ value?: unknown }>(envelope, aad(workspaceId, id));
  if (typeof payload.value !== "string") {
    throw new WorkspaceError("STORAGE_ERROR", "Stored secret payload is malformed", 500);
  }
  return payload.value;
}

interface SecretRow {
  id: string;
  name: string;
  kind: string;
  endpoint: string | null;
  notes: string | null;
  expires_at: Date | string | null;
  last_revealed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function toMetadata(row: SecretRow): SecretMetadata {
  return {
    id: row.id,
    name: row.name,
    kind: SECRET_KINDS.includes(row.kind as SecretKind) ? (row.kind as SecretKind) : "other",
    endpoint: row.endpoint,
    notes: row.notes,
    expiresAt: toIso(row.expires_at),
    lastRevealedAt: toIso(row.last_revealed_at),
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

const METADATA_COLUMNS =
  "id, name, kind, endpoint, notes, expires_at, last_revealed_at, created_at, updated_at";

export async function listSecrets(
  workspaceId: string = SECRETS_WORKSPACE_ID,
): Promise<SecretMetadata[]> {
  const res = await pgQuery<SecretRow>(
    `SELECT ${METADATA_COLUMNS} FROM workspace_secrets
     WHERE workspace_id = $1 ORDER BY name ASC, created_at ASC`,
    [workspaceId],
  );
  return res.rows.map(toMetadata);
}

export async function createSecret(
  input: SecretInput,
  workspaceId: string = SECRETS_WORKSPACE_ID,
): Promise<SecretMetadata> {
  if (!input.value) throw invalid("value is required");
  const id = `sec_${randomBytes(9).toString("hex")}`;
  const encrypted = encryptSecretValue(workspaceId, id, input.value);
  const res = await pgQuery<SecretRow>(
    `INSERT INTO workspace_secrets
       (id, workspace_id, name, kind, endpoint, notes, encrypted_value, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${METADATA_COLUMNS}`,
    [id, workspaceId, input.name, input.kind, input.endpoint, input.notes, encrypted, input.expiresAt],
  );
  return toMetadata(res.rows[0]!);
}

export async function updateSecret(
  id: string,
  input: SecretInput,
  workspaceId: string = SECRETS_WORKSPACE_ID,
): Promise<SecretMetadata> {
  const encrypted = input.value ? encryptSecretValue(workspaceId, id, input.value) : null;
  const res = await pgQuery<SecretRow>(
    `UPDATE workspace_secrets SET
       name = $3, kind = $4, endpoint = $5, notes = $6, expires_at = $7,
       encrypted_value = COALESCE($8, encrypted_value), updated_at = NOW()
     WHERE id = $1 AND workspace_id = $2
     RETURNING ${METADATA_COLUMNS}`,
    [id, workspaceId, input.name, input.kind, input.endpoint, input.notes, input.expiresAt, encrypted],
  );
  if (!res.rows[0]) throw new WorkspaceError("NOT_FOUND", "Secret not found", 404);
  return toMetadata(res.rows[0]);
}

export async function deleteSecret(
  id: string,
  workspaceId: string = SECRETS_WORKSPACE_ID,
): Promise<void> {
  const res = await pgQuery(
    `DELETE FROM workspace_secrets WHERE id = $1 AND workspace_id = $2`,
    [id, workspaceId],
  );
  if (!res.rowCount) throw new WorkspaceError("NOT_FOUND", "Secret not found", 404);
}

/** Decrypts one secret and stamps last_revealed_at. Owner-session callers only. */
export async function revealSecret(
  id: string,
  workspaceId: string = SECRETS_WORKSPACE_ID,
): Promise<{ id: string; value: string }> {
  const res = await pgQuery<{ encrypted_value: string }>(
    `SELECT encrypted_value FROM workspace_secrets WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
    [id, workspaceId],
  );
  const row = res.rows[0];
  if (!row) throw new WorkspaceError("NOT_FOUND", "Secret not found", 404);
  const value = decryptSecretValue(workspaceId, id, row.encrypted_value);
  await pgQuery(
    `UPDATE workspace_secrets SET last_revealed_at = NOW() WHERE id = $1 AND workspace_id = $2`,
    [id, workspaceId],
  );
  return { id, value };
}
