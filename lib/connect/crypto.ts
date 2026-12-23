import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { WorkspaceError } from "@/lib/workspace/types";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const ENVELOPE_VERSION = "v1";

function deriveMasterKey(): Buffer {
  const raw =
    process.env.CONNECT_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "";
  if (!raw) {
    if (process.env.NODE_ENV === "production" || process.env.VERCEL === "1") {
      throw new WorkspaceError(
        "STORAGE_UNAVAILABLE",
        "CONNECT_ENCRYPTION_KEY or SESSION_SECRET is required to encrypt external credentials.",
        503,
      );
    }
    // Deterministic dev/test-only fallback when running unit tests without env secrets.
    return Buffer.from(
      hkdfSync("sha256", Buffer.from("unrift-connect-dev-key"), Buffer.from("unrift-connect"), Buffer.from("credential-custody"), KEY_BYTES),
    );
  }
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(raw, "utf8"), Buffer.from("unrift-connect-v1"), Buffer.from("aes-256-gcm-credentials"), KEY_BYTES),
  );
}

/**
 * Encrypts a JSON credential payload with AES-256-GCM bound to AAD (`workspaceId:contextId`).
 * External credentials are NEVER stored in plaintext and NEVER returned to AI models or UI clients.
 */
export function encryptCredentials(payload: Record<string, unknown>, aad: string): string {
  const key = deriveMasterKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptCredentials<T = Record<string, unknown>>(envelope: string, aad: string): T {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new WorkspaceError("STORAGE_ERROR", "Malformed encrypted credential envelope", 500);
  }
  const key = deriveMasterKey();
  const iv = Buffer.from(parts[1]!, "base64url");
  const tag = Buffer.from(parts[2]!, "base64url");
  const ciphertext = Buffer.from(parts[3]!, "base64url");
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  try {
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    return JSON.parse(plaintext) as T;
  } catch {
    throw new WorkspaceError(
      "UNAUTHORIZED",
      "Stored credentials could not be decrypted (key mismatch or tampered ciphertext). Reauthorize the connection.",
      401,
    );
  }
}
