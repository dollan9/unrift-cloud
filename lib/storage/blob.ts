import { createHash } from "node:crypto";
import { WorkspaceError } from "@/lib/workspace/types";

export interface StoredObjectMeta {
  provider: "vercel-blob" | "unconfigured";
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  url: string | null;
}

export function isBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

/**
 * Private persistent object storage adapter (Vercel Blob REST API).
 * Fails explicitly when BLOB_READ_WRITE_TOKEN is not configured — never fakes remote availability.
 */
export async function putPrivateObject(input: {
  workspaceId: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}): Promise<StoredObjectMeta> {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token) {
    throw new WorkspaceError(
      "STORAGE_UNAVAILABLE",
      "Persistent object storage (BLOB_READ_WRITE_TOKEN) is not configured.",
      503,
    );
  }
  const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "artifact.bin";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const objectKey = `${input.workspaceId}/${sha256.slice(0, 12)}-${safeName}`;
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
