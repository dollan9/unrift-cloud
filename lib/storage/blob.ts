import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { WorkspaceError } from "@/lib/workspace/types";

export interface StoredObjectMeta {
  provider: "vercel-blob" | "local-blob" | "unconfigured";
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  url: string | null;
}

export function isBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.UNRIFT_BLOB_LOCAL_DIR?.trim());
}

export function getBlobProviderLabel(): string {
  if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) return "Private Vercel Blob";
  if (process.env.UNRIFT_BLOB_LOCAL_DIR?.trim()) return "Local Private Object Store";
  return "Unconfigured";
}

function getSafeLocalPath(rootDir: string, objectKey: string): string {
  const safeKey = objectKey.replace(/[^a-zA-Z0-9._/-]/g, "_").replace(/\.\./g, "_");
  const full = resolve(rootDir, safeKey);
  const resolvedRoot = resolve(rootDir);
  if (!full.startsWith(resolvedRoot)) {
    throw new WorkspaceError("VALIDATION", "Invalid object storage key", 400);
  }
  return full;
}

/**
 * Private persistent object storage adapter (Vercel Blob REST API, plus explicit local directory
 * storage when `UNRIFT_BLOB_LOCAL_DIR` is set for isolated self-hosted/testing).
 * Fails explicitly with HTTP 503 when unconfigured — never fakes remote availability.
 */
export async function putPrivateObject(input: {
  workspaceId: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}): Promise<StoredObjectMeta> {
  const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "artifact.bin";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const objectKey = `${input.workspaceId}/${sha256.slice(0, 12)}-${safeName}`;

  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (token) {
    const res = await fetch(`https://blob.vercel-storage.com/${encodeURIComponent(objectKey)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-content-type": input.contentType || "application/octet-stream",
        "x-access": "private",
        "x-add-random-suffix": "0",
      },
      body: Buffer.from(input.bytes),
    });
    if (!res.ok) {
      throw new WorkspaceError(
        "STORAGE_ERROR",
        `Object storage upload failed (HTTP ${res.status})`,
        502,
      );
    }
    const json = (await res.json().catch(() => ({}))) as { url?: string };
    return {
      provider: "vercel-blob",
      objectKey,
      sha256,
      sizeBytes: input.bytes.byteLength,
      url: json.url ?? null,
    };
  }

  const localDir = process.env.UNRIFT_BLOB_LOCAL_DIR?.trim();
  if (localDir) {
    const target = getSafeLocalPath(localDir, objectKey);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, input.bytes, { mode: 0o600 });
    return {
      provider: "local-blob",
      objectKey,
      sha256,
      sizeBytes: input.bytes.byteLength,
      url: null,
    };
  }

  throw new WorkspaceError(
    "STORAGE_UNAVAILABLE",
    "Persistent object storage (BLOB_READ_WRITE_TOKEN) is not configured.",
    503,
  );
}

/**
 * Retrieves private object bytes for an authenticated download proxy.
 */
export async function getPrivateObject(input: {
  provider: string;
  objectKey: string;
  url?: string | null;
}): Promise<Buffer> {
  if (input.provider === "vercel-blob") {
    const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
    if (!token) {
      throw new WorkspaceError("STORAGE_UNAVAILABLE", "BLOB_READ_WRITE_TOKEN is not configured", 503);
    }
    const targetUrl = input.url || `https://blob.vercel-storage.com/${encodeURIComponent(input.objectKey)}`;
    const res = await fetch(targetUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new WorkspaceError("NOT_FOUND", `Stored object could not be retrieved (HTTP ${res.status})`, res.status === 404 ? 404 : 502);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  if (input.provider === "local-blob") {
    const localDir = process.env.UNRIFT_BLOB_LOCAL_DIR?.trim();
    if (!localDir) {
      throw new WorkspaceError("STORAGE_UNAVAILABLE", "UNRIFT_BLOB_LOCAL_DIR is not configured", 503);
    }
    const target = getSafeLocalPath(localDir, input.objectKey);
    try {
      return await readFile(target);
    } catch {
      throw new WorkspaceError("NOT_FOUND", "Stored object not found on disk", 404);
    }
  }

  throw new WorkspaceError("STORAGE_UNAVAILABLE", `Unsupported object storage provider: ${input.provider}`, 503);
}
