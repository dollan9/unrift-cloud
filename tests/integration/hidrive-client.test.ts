import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HiDriveClient } from "@/lib/hidrive/client";
import { createMockHiDrive, mockCredentials, type MockHiDrive } from "../hidrive/mock-hidrive";

describe("HiDrive API client", () => {
  let mock: MockHiDrive;
  let client: HiDriveClient;

  beforeAll(async () => {
    mock = await createMockHiDrive();
    client = new HiDriveClient({
      accessToken: mockCredentials.accessToken,
      baseUrl: mock.apiUrl,
    });
  });

  afterAll(async () => {
    await mock.close();
  });

  it("refuses traversal and control characters in paths", async () => {
    await expect(client.download("/Documents/../secret")).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
    await expect(client.stat("/Documents/\u0000name")).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
    await expect(
      client.remove("/Documents/../secret", { confirm: true, kind: "file" }),
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
  });

  it("lists a directory with decoded names and metadata", async () => {
    const listing = await client.list("/");
    expect(listing.path).toBe("/");
    expect(listing.totalMembers).toBe(3);
    expect(listing.entries.map((entry) => entry.name)).toEqual([
      "Documents",
      "Empty",
      "Photos",
    ]);
    const documents = listing.entries.find((entry) => entry.name === "Documents")!;
    expect(documents).toMatchObject({
      directory: true,
      type: "dir",
      memberCount: 2,
    });
    expect(documents.modifiedAt).toBe("2023-11-14T22:13:20.000Z");
    expect(documents.size).toBe(19);

    const request = new URL(mock.requests.at(-1)!.path, "http://localhost");
    expect(request.searchParams.get("path")).toBe("/");
    expect(request.searchParams.get("members")).toBe("all");
    expect(request.searchParams.get("limit")).toBe("0,100");
  });

  it("paginates with offset and limit", async () => {
    const first = await client.list("/", { limit: 2 });
    expect(first.entries).toHaveLength(2);
    expect(first.nextOffset).toBe(2);

    const second = await client.list("/", { offset: first.nextOffset!, limit: 2 });
    expect(second.entries).toHaveLength(1);
    expect(second.nextOffset).toBeNull();
  });

  it("decodes URL-encoded member names", async () => {
    const listing = await client.list("/Documents");
    expect(listing.entries.map((entry) => entry.name)).toContain("rapport 2026.txt");
    const report = listing.entries.find((entry) => entry.name === "rapport 2026.txt")!;
    expect(report.path).toBe("/Documents/rapport 2026.txt");
    expect(report.mimeType).toBe("text/plain");
  });

  it("reads metadata for a single object", async () => {
    const entry = await client.stat("/Documents/notes.txt");
    expect(entry).toMatchObject({
      name: "notes.txt",
      path: "/Documents/notes.txt",
      type: "file",
      directory: false,
      size: 11,
      mimeType: "text/plain",
    });
  });

  it("downloads a file and a single byte range", async () => {
    const full = await client.download("/Documents/notes.txt");
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(await full.text()).toBe("hello world");

    const range = await client.download("/Documents/notes.txt", { start: 6 });
    expect(range.status).toBe(206);
    expect(range.headers.get("content-range")).toBe("bytes 6-10/11");
    expect(await range.text()).toBe("world");

    await expect(
      client.download("/Documents/notes.txt", { start: 99 }),
    ).rejects.toMatchObject({ code: "HTTP_416" });
  });

  it("uploads new files and overwrites existing ones", async () => {
    const created = await client.upload("/Documents/new.txt", "new file", {
      contentType: "text/plain",
    });
    expect(created).toMatchObject({
      name: "new.txt",
      path: "/Documents/new.txt",
      size: 8,
    });
    expect((await client.download("/Documents/new.txt")).status).toBe(200);

    const overwritten = await client.upload("/Documents/new.txt", "replaced", {
      overwrite: true,
      contentType: "text/plain",
    });
    expect(overwritten.size).toBe(8);
    expect(await (await client.download("/Documents/new.txt")).text()).toBe("replaced");

    await expect(
      client.upload("/Documents/new.txt", "duplicate"),
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });

  it("refuses deletes without explicit confirmation", async () => {
    const before = mock.requests.length;
    await expect(
      client.remove("/Documents/new.txt", { kind: "file" } as never),
    ).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(mock.requests.length).toBe(before);
  });

  it("deletes files and empty or recursive directories", async () => {
    await client.remove("/Documents/new.txt", { confirm: true, kind: "file" });
    await expect(client.stat("/Documents/new.txt")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    await expect(
      client.remove("/Documents", { confirm: true, kind: "dir" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await client.remove("/Empty", { confirm: true, kind: "dir", recursive: true });
    const root = await client.list("/");
    expect(root.entries.map((entry) => entry.name)).not.toContain("Empty");
  });

  it("maps an invalid token to a typed error", async () => {
    const bad = new HiDriveClient({
      accessToken: "wrong-token",
      baseUrl: mock.apiUrl,
    });
    await expect(bad.list("/")).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      remoteCode: "401",
    });
  });

  it("refreshes once after a 401", async () => {
    let tokenCalls = 0;
    let refreshes = 0;
    const retrying = new HiDriveClient({
      baseUrl: mock.apiUrl,
      tokenProvider: async () => {
        tokenCalls += 1;
        return tokenCalls === 1 ? "wrong-token" : mockCredentials.accessToken;
      },
      refreshToken: async () => {
        refreshes += 1;
        return mockCredentials.accessToken;
      },
    });
    const listing = await retrying.list("/");
    expect(listing.totalMembers).toBeGreaterThan(0);
    expect(refreshes).toBe(1);
    const lastTwo = mock.requests.slice(-2);
    expect(lastTwo[0].authorization).toBe("Bearer wrong-token");
    expect(lastTwo[1].authorization).toBe(`Bearer ${mockCredentials.accessToken}`);
  });
});
