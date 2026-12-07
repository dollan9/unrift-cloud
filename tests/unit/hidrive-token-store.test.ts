import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EnvTokenStore,
  FileTokenStore,
  defaultTokenFilePath,
  getHiDriveTokenStore,
  type StoredHiDriveTokens,
} from "@/lib/hidrive/token-store";

const key = Buffer.alloc(32, 7).toString("base64");

function sampleTokens(): StoredHiDriveTokens {
  return {
    accessToken: "access-token-value",
    refreshToken: "refresh-token-value",
    accessTokenExpiresAt: 1_800_000_000_000,
    scope: "admin,rw",
    tokenType: "Bearer",
    accountId: "user-1",
    alias: "operator",
    updatedAt: 1_700_000_000_000,
  };
}

describe("HiDrive token store", () => {
  let dir: string;
  let filePath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "unrift-hidrive-"));
    filePath = join(dir, "nested", "token.enc");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("round-trips tokens through an encrypted file", async () => {
    const store = new FileTokenStore({ filePath, keyMaterial: key });
    await store.write(sampleTokens());

    const raw = await readFile(filePath, "utf8");
    expect(raw).not.toContain("refresh-token-value");
    expect(raw).not.toContain("access-token-value");
    expect(JSON.parse(raw)).toMatchObject({ v: 1 });

    await expect(store.read()).resolves.toEqual(sampleTokens());
  });

  it("returns null for a missing token file", async () => {
    const store = new FileTokenStore({ filePath, keyMaterial: key });
    await expect(store.read()).resolves.toBeNull();
  });

  it("clears the token file", async () => {
    const store = new FileTokenStore({ filePath, keyMaterial: key });
    await store.write(sampleTokens());
    await expect(store.clear()).resolves.toBe(true);
    await expect(store.read()).resolves.toBeNull();
    await expect(store.clear()).resolves.toBe(true);
  });

  it("rejects a different encryption key", async () => {
    const store = new FileTokenStore({ filePath, keyMaterial: key });
    await store.write(sampleTokens());
    const other = new FileTokenStore({
      filePath,
      keyMaterial: Buffer.alloc(32, 9).toString("base64"),
    });
    await expect(other.read()).rejects.toMatchObject({ code: "TOKEN_STORE_INVALID" });
  });

  it("rejects a malformed envelope", async () => {
    await mkdir(join(dir, "nested"), { recursive: true });
    await writeFile(filePath, "{not-json", "utf8");
    const store = new FileTokenStore({ filePath, keyMaterial: key });
    await expect(store.read()).rejects.toMatchObject({ code: "TOKEN_STORE_INVALID" });
  });

  it("requires a key before writing", async () => {
    const store = new FileTokenStore({ filePath, keyMaterial: null });
    await expect(store.write(sampleTokens())).rejects.toMatchObject({
      code: "TOKEN_STORE_KEY",
    });
  });

  it("reads an environment refresh token without exposing writes", async () => {
    const store = new EnvTokenStore({
      HIDRIVE_REFRESH_TOKEN: "env-refresh",
      HIDRIVE_SCOPE: "admin,rw",
    });
    await expect(store.read()).resolves.toMatchObject({
      refreshToken: "env-refresh",
      accessToken: "",
      scope: "admin,rw",
    });
    await expect(store.write(sampleTokens())).rejects.toMatchObject({
      code: "TOKEN_STORE_READ_ONLY",
    });
    await expect(store.clear()).resolves.toBe(false);
  });

  it("selects a store from the environment", () => {
    expect(
      getHiDriveTokenStore({
        HIDRIVE_TOKEN_STORE: "env",
        HIDRIVE_REFRESH_TOKEN: "env-refresh",
      }).kind,
    ).toBe("env");
    expect(
      getHiDriveTokenStore({
        HIDRIVE_REFRESH_TOKEN: "env-refresh",
      }).kind,
    ).toBe("env");
    expect(getHiDriveTokenStore({ HIDRIVE_TOKEN_STORE: "file" }).kind).toBe("file");
    expect(
      defaultTokenFilePath({ HIDRIVE_TOKEN_FILE: "/tmp/custom-token.enc" }),
    ).toBe("/tmp/custom-token.enc");
  });
});
