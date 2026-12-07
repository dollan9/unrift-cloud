import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, HEAD } from "@/app/api/storage/download/route";
import { getAdapter, resetAdapterForTests } from "@/lib/adapter";

const filePath = "/Projects/Field Notes/Method.md";

async function expectedBytes(): Promise<Uint8Array> {
  const handle = await getAdapter().download({ path: filePath });
  return new Uint8Array(await new Response(handle.stream).arrayBuffer());
}

function downloadRequest(headers: Record<string, string> = {}, method = "GET") {
  return new Request(
    `http://localhost/api/storage/download?path=${encodeURIComponent(filePath)}`,
    { headers, method },
  );
}

describe("download route", () => {
  let bytes: Uint8Array;

  beforeAll(async () => {
    process.env.UNRIFT_ADAPTER = "mock";
    resetAdapterForTests();
    bytes = await expectedBytes();
  });

  afterAll(() => {
    resetAdapterForTests();
    delete process.env.UNRIFT_ADAPTER;
  });

  it("streams the whole object with metadata headers", async () => {
    const response = await GET(downloadRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get("x-unrift-object-size")).toBe(String(bytes.byteLength));
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("x-checksum-sha256")).toMatch(/^[0-9a-f]{64}$/);
    const body = new Uint8Array(await response.arrayBuffer());
    expect(body).toEqual(bytes);
  });

  it("answers HEAD without a body", async () => {
    const response = await HEAD(downloadRequest({}, "HEAD"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-unrift-object-size")).toBe(String(bytes.byteLength));
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it("serves bounded, open-ended and suffix byte ranges", async () => {
    const bounded = await GET(downloadRequest({ range: "bytes=5-9" }));
    expect(bounded.status).toBe(206);
    expect(bounded.headers.get("content-range")).toBe(
      `bytes 5-9/${bytes.byteLength}`,
    );
    expect(bounded.headers.get("content-length")).toBe("5");
    expect(new Uint8Array(await bounded.arrayBuffer())).toEqual(bytes.slice(5, 10));

    const open = await GET(downloadRequest({ range: "bytes=10-" }));
    expect(open.status).toBe(206);
    expect(open.headers.get("content-length")).toBe(String(bytes.byteLength - 10));
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(bytes.slice(10));

    const suffix = await GET(downloadRequest({ range: "bytes=-4" }));
    expect(suffix.status).toBe(206);
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(bytes.slice(-4));
  });

  it("rejects an unsatisfiable range", async () => {
    const response = await GET(
      downloadRequest({ range: `bytes=${bytes.byteLength}-` }),
    );
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe(`bytes */${bytes.byteLength}`);
  });

  it("requires a path", async () => {
    const response = await GET(
      new Request("http://localhost/api/storage/download"),
    );
    expect(response.status).toBe(400);
  });
});
