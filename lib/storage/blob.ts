import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve,sep } from "node:path";
import { get as blobGet } from "@vercel/blob";
import { WorkspaceError } from "@/lib/workspace/types";

export interface StoredObjectMeta {
  provider: "vercel-blob" | "local-blob" | "unconfigured";
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  url: string | null;
}

export function hasExplicitTestBlobStore(){return process.env.NODE_ENV==="test"&&Boolean(process.env.UNRIFT_BLOB_LOCAL_DIR?.trim());}

function getSafeLocalPath(rootDir: string, objectKey: string): string {
  const safeKey = objectKey.replace(/[^a-zA-Z0-9._/-]/g, "_").replace(/\.\./g, "_");
  const full = resolve(rootDir, safeKey);
  const resolvedRoot = resolve(rootDir);
  if (!full.startsWith(resolvedRoot+sep)) {
    throw new WorkspaceError("VALIDATION", "Invalid object storage key", 400);
  }
  return full;
}

/**
 * Explicitly local synthetic test writer. Deployed binaries never write to legacy Vercel Blob or this local store.
 * Only available with NODE_ENV=test and UNRIFT_BLOB_LOCAL_DIR set.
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

  const localDir = process.env.UNRIFT_BLOB_LOCAL_DIR?.trim();
  if (localDir && hasExplicitTestBlobStore()) {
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
    "Private HiDrive and the durable workspace grant are required for new artifact uploads.",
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
    try {
      const res = await blobGet(input.url || input.objectKey, {
        access: "private",
        token,
      });
      if (!res || res.statusCode !== 200 || !res.stream) {
        throw new WorkspaceError("NOT_FOUND", "Stored object not found in private Blob store", 404);
      }
      const arr = await new Response(res.stream).arrayBuffer();
      return Buffer.from(arr);
    } catch (err) {
      if (err instanceof WorkspaceError) throw err;
      throw new WorkspaceError(
        "STORAGE_ERROR",
        "Stored object could not be retrieved from the legacy provider.",
        502,
      );
    }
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
