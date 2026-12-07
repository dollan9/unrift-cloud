import { getAdapter } from "@/lib/adapter";
import { errorResponse, searchParams } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

interface ByteRange {
  start: number;
  end: number;
}

function parseRange(header: string | null, size: number): ByteRange | "invalid" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0 || size === 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isInteger(start) || start < 0 || size === 0 || start >= size) {
    return "invalid";
  }
  const requestedEnd = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isInteger(requestedEnd) || requestedEnd < start) return "invalid";
  return { start, end: Math.min(requestedEnd, size - 1) };
}

function rangeStream(
  stream: ReadableStream<Uint8Array>,
  range: ByteRange,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  let position = 0;
  let done = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (position <= range.end) {
          const next = await reader.read();
          if (next.done) {
            done = true;
            controller.close();
            return;
          }
          const value = next.value;
          if (!value || value.byteLength === 0) continue;
          const chunkStart = position;
          const chunkEnd = position + value.byteLength - 1;
          position += value.byteLength;
          if (chunkEnd < range.start) continue;
          const from = Math.max(0, range.start - chunkStart);
          const to = Math.min(value.byteLength, range.end - chunkStart + 1);
          if (to > from) controller.enqueue(value.slice(from, to));
          if (position > range.end) {
            done = true;
            controller.close();
            try {
              await reader.cancel();
            } catch {
              // stream already released
            }
          }
          return;
        }
        done = true;
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      if (done) return;
      return reader.cancel(reason);
    },
  });
}

function metadataHeaders(checksum: string, size: number, name: string) {
  return {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    "X-Checksum-Sha256": checksum,
    "X-Unrift-Object-Size": String(size),
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
}

async function respond(request: Request, headOnly: boolean) {
  const path = searchParams(request).get("path");
  if (!path) {
    return new Response(JSON.stringify({ error: "path is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const handle = await getAdapter().download({ path });
    const headers = metadataHeaders(handle.checksum, handle.bytes, handle.name);

    if (headOnly) {
      try {
        await handle.stream.cancel();
      } catch {
        // stream already closed
      }
      return new Response(null, {
        status: 200,
        headers: { ...headers, "Content-Length": String(handle.bytes) },
      });
    }

    const range = parseRange(request.headers.get("range"), handle.bytes);
    if (range === "invalid") {
      try {
        await handle.stream.cancel();
      } catch {
        // stream already closed
      }
      return new Response(null, {
        status: 416,
        headers: {
          ...headers,
          "Content-Range": `bytes */${handle.bytes}`,
        },
      });
    }

    if (range) {
      return new Response(rangeStream(handle.stream, range), {
        status: 206,
        headers: {
          ...headers,
          "Content-Length": String(range.end - range.start + 1),
          "Content-Range": `bytes ${range.start}-${range.end}/${handle.bytes}`,
        },
      });
    }

    return new Response(handle.stream, {
      status: 200,
      headers: { ...headers, "Content-Length": String(handle.bytes) },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(request: Request) {
  return respond(request, false);
}

export async function HEAD(request: Request) {
  return respond(request, true);
}
