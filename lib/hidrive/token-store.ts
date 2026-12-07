import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { HiDriveTokens } from "./oauth";
import { HiDriveTokenStoreError } from "./errors";

export interface StoredHiDriveTokens extends HiDriveTokens {
  updatedAt: number;
}

export interface TokenStore {
  readonly kind: "file" | "env" | "cookie";
  read(): Promise<StoredHiDriveTokens | null>;
  write(tokens: StoredHiDriveTokens): Promise<void>;
  clear(): Promise<boolean>;
}

interface Envelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

type Env = Record<string, string | undefined>;

function deriveKey(material: string | null): Buffer {
  if (!material || !material.trim()) {
    throw new HiDriveTokenStoreError(
      "Set HIDRIVE_TOKEN_KEY or SESSION_SECRET before using the HiDrive token file.",
      "TOKEN_STORE_KEY",
    );
  }
  if (/^[0-9a-f]{64}$/i.test(material)) return Buffer.from(material, "hex");
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(material)) {
    const decoded = Buffer.from(material, "base64");
    if (decoded.length === 32) return decoded;
  }
  return createHash("sha256").update("unrift-hidrive-token-v1\0").update(material).digest();
}

function encrypt(tokens: StoredHiDriveTokens, material: string | null): Envelope {
  const key = deriveKey(material);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(tokens), "utf8")),
    cipher.final(),
  ]);
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

function decrypt(envelope: Envelope, material: string | null): StoredHiDriveTokens {
  const key = deriveKey(material);
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(envelope.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const clear = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]);
    const parsed = JSON.parse(clear.toString("utf8")) as Partial<StoredHiDriveTokens>;
    if (
      typeof parsed.refreshToken !== "string" ||
      !parsed.refreshToken ||
      typeof parsed.accessToken !== "string" ||
      typeof parsed.accessTokenExpiresAt !== "number"
    ) {
      throw new Error("invalid token payload");
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      accessTokenExpiresAt: parsed.accessTokenExpiresAt,
      scope: typeof parsed.scope === "string" ? parsed.scope : null,
      tokenType: typeof parsed.tokenType === "string" ? parsed.tokenType : "Bearer",
      accountId: typeof parsed.accountId === "string" ? parsed.accountId : null,
      alias: typeof parsed.alias === "string" ? parsed.alias : null,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    throw new HiDriveTokenStoreError(
      "The HiDrive token file could not be decrypted.",
      "TOKEN_STORE_INVALID",
    );
  }
}

export function defaultTokenFilePath(env: Env = process.env): string {
  return env.HIDRIVE_TOKEN_FILE?.trim() || resolve(process.cwd(), ".unrift", "hidrive-token.enc");
}

export function tokenKeyMaterial(env: Env = process.env): string | null {
  return env.HIDRIVE_TOKEN_KEY?.trim() || env.SESSION_SECRET?.trim() || null;
}

function isEnvelope(value: unknown): value is Envelope {
  const envelope = value as Partial<Envelope> | null;
  return (
    envelope?.v === 1 &&
    typeof envelope.iv === "string" &&
    typeof envelope.tag === "string" &&
    typeof envelope.data === "string"
  );
}

/** Serialises a token payload for an HttpOnly cookie (base64url envelope). */
export function encryptTokenCookie(
  tokens: StoredHiDriveTokens,
  material: string | null,
): string {
  return Buffer.from(JSON.stringify(encrypt(tokens, material)), "utf8").toString("base64url");
}

export function decryptTokenCookie(
  value: string,
  material: string | null,
): StoredHiDriveTokens {
  let envelope: unknown;
  try {
    envelope = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw new HiDriveTokenStoreError(
      "The HiDrive token cookie could not be decrypted.",
      "TOKEN_STORE_INVALID",
    );
  }
  if (!isEnvelope(envelope)) {
    throw new HiDriveTokenStoreError(
      "The HiDrive token cookie could not be decrypted.",
      "TOKEN_STORE_INVALID",
    );
  }
  return decrypt(envelope, material);
}

export class FileTokenStore implements TokenStore {
  readonly kind = "file" as const;
  private readonly filePath: string;
  private readonly keyMaterial: string | null;

  constructor(options: { filePath: string; keyMaterial: string | null }) {
    this.filePath = options.filePath;
    this.keyMaterial = options.keyMaterial;
  }

  async read(): Promise<StoredHiDriveTokens | null> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new HiDriveTokenStoreError("The HiDrive token file could not be read.");
    }

    let envelope: Envelope;
    try {
      envelope = JSON.parse(raw) as Envelope;
    } catch {
      throw new HiDriveTokenStoreError(
        "The HiDrive token file could not be decrypted.",
        "TOKEN_STORE_INVALID",
      );
    }
    if (
      envelope?.v !== 1 ||
      typeof envelope.iv !== "string" ||
      typeof envelope.tag !== "string" ||
      typeof envelope.data !== "string"
    ) {
      throw new HiDriveTokenStoreError(
        "The HiDrive token file could not be decrypted.",
        "TOKEN_STORE_INVALID",
      );
    }
    return decrypt(envelope, this.keyMaterial);
  }

  async write(tokens: StoredHiDriveTokens): Promise<void> {
    if (!tokens.refreshToken) {
      throw new HiDriveTokenStoreError("HiDrive did not return a refresh token.");
    }
    const encrypted = JSON.stringify(encrypt(tokens, this.keyMaterial));
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, this.filePath);
  }

  async clear(): Promise<boolean> {
    try {
      await unlink(this.filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new HiDriveTokenStoreError("The HiDrive token file could not be cleared.");
      }
    }
    return true;
  }
}

export class EnvTokenStore implements TokenStore {
  readonly kind = "env" as const;
  private readonly env: Env;

  constructor(env: Env = process.env) {
    this.env = env;
  }

  async read(): Promise<StoredHiDriveTokens | null> {
    const refreshToken = this.env.HIDRIVE_REFRESH_TOKEN?.trim();
    if (!refreshToken) return null;
    return {
      refreshToken,
      accessToken: "",
      accessTokenExpiresAt: 0,
      scope: this.env.HIDRIVE_SCOPE?.trim() || null,
      tokenType: "Bearer",
      accountId: null,
      alias: null,
      updatedAt: 0,
    };
  }

  async write(_tokens: StoredHiDriveTokens): Promise<void> {
    throw new HiDriveTokenStoreError(
      "Environment tokens are read-only. Update HIDRIVE_REFRESH_TOKEN in the deployment.",
      "TOKEN_STORE_READ_ONLY",
    );
  }

  async clear(): Promise<boolean> {
    return false;
  }
}

export class CookieTokenStore implements TokenStore {
  readonly kind = "cookie" as const;
  private readonly value: string | null;
  private readonly keyMaterial: string | null;

  constructor(options: { value?: string | null; keyMaterial: string | null }) {
    this.value = options.value?.trim() || null;
    this.keyMaterial = options.keyMaterial;
  }

  async read(): Promise<StoredHiDriveTokens | null> {
    if (!this.value) return null;
    return decryptTokenCookie(this.value, this.keyMaterial);
  }

  async write(_tokens: StoredHiDriveTokens): Promise<void> {
    throw new HiDriveTokenStoreError(
      "Cookie tokens are written by the OAuth callback.",
      "TOKEN_STORE_READ_ONLY",
    );
  }

  async clear(): Promise<boolean> {
    return true;
  }
}

export function getHiDriveTokenStore(
  env: Env = process.env,
  options: { cookieValue?: string | null } = {},
): TokenStore {
  const mode = env.HIDRIVE_TOKEN_STORE?.trim().toLowerCase();
  if (mode === "env") return new EnvTokenStore(env);
  const keyMaterial = tokenKeyMaterial(env);
  if (mode === "cookie") {
    return new CookieTokenStore({ value: options.cookieValue, keyMaterial });
  }
  if (mode === "file" || !env.HIDRIVE_REFRESH_TOKEN?.trim()) {
    if (mode !== "file" && (env.VERCEL === "1" || env.VERCEL === "true")) {
      return new CookieTokenStore({ value: options.cookieValue, keyMaterial });
    }
    return new FileTokenStore({
      filePath: defaultTokenFilePath(env),
      keyMaterial,
    });
  }
  return new EnvTokenStore(env);
}
