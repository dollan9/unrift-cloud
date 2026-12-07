import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CookieTokenStore,
  EnvTokenStore,
  FileTokenStore,
  decryptTokenCookie,
  defaultTokenFilePath,
  encryptTokenCookie,
  getHiDriveTokenStore,
  type StoredHiDriveTokens,
} from "@/lib/hidrive/token-store";
import { getHiDriveStatus } from "@/lib/hidrive/status";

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
      getHiDriveTokenStore({
        HIDRIVE_TOKEN_STORE: "file",
        VERCEL: "1",
      }).kind,
    ).toBe("file");
    expect(getHiDriveTokenStore({ VERCEL: "1" }).kind).toBe("cookie");
    expect(
      getHiDriveTokenStore({
        VERCEL: "1",
        HIDRIVE_REFRESH_TOKEN: "env-refresh",
      }).kind,
    ).toBe("env");
    expect(
      defaultTokenFilePath({ HIDRIVE_TOKEN_FILE: "/tmp/custom-token.enc" }),
    ).toBe("/tmp/custom-token.enc");
  });

  it("round-trips tokens through an encrypted cookie", async () => {
    const value = encryptTokenCookie(sampleTokens(), key);
    expect(value).not.toContain("refresh-token-value");
    expect(decryptTokenCookie(value, key)).toEqual(sampleTokens());

    const store = new CookieTokenStore({ value, keyMaterial: key });
    await expect(store.read()).resolves.toEqual(sampleTokens());
    await expect(store.clear()).resolves.toBe(true);
    await expect(store.write(sampleTokens())).rejects.toMatchObject({
      code: "TOKEN_STORE_READ_ONLY",
    });
  });

  it("reports cookie-backed connection status", async () => {
    const env = {
      HIDRIVE_CLIENT_ID: "client",
      HIDRIVE_CLIENT_SECRET: "secret",
      HIDRIVE_TOKEN_STORE: "cookie",
      HIDRIVE_TOKEN_KEY: key,
    };
    const connected = await getHiDriveStatus({
      env,
      cookieValue: encryptTokenCookie(sampleTokens(), key),
    });
    expect(connected).toMatchObject({
      state: "connected",
      store: "cookie",
      writable: true,
      alias: "operator",
    });

    const empty = await getHiDriveStatus({ env });
    expect(empty).toMatchObject({ state: "disconnected", store: "cookie", writable: true });
  });

  it("returns null for an absent cookie and rejects tampering", async () => {
    const store = new CookieTokenStore({ value: null, keyMaterial: key });
    await expect(store.read()).resolves.toBeNull();

    const value = encryptTokenCookie(sampleTokens(), key);
    const index = Math.floor(value.length / 2);
    const replacement = value[index] === "A" ? "B" : "A";
    const tampered = `${value.slice(0, index)}${replacement}${value.slice(index + 1)}`;
    await expect(
      new CookieTokenStore({ value: tampered, keyMaterial: key }).read(),
    ).rejects.toMatchObject({ code: "TOKEN_STORE_INVALID" });
    const other = new CookieTokenStore({
      value,
      keyMaterial: Buffer.alloc(32, 9).toString("base64"),
    });
    await expect(other.read()).rejects.toMatchObject({ code: "TOKEN_STORE_INVALID" });
  });
});
