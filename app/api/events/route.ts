import { getAdapter } from "@/lib/adapter";
import type { UnriftEvent } from "@/lib/adapter/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const adapter = getAdapter();
  const lastEventId =
    request.headers.get("last-event-id") ||
    new URL(request.url).searchParams.get("lastEventId");
  const lifetime = AbortSignal.timeout(25_000);
  const signal = AbortSignal.any([request.signal, lifetime]);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // stream already closed
        }
      };
      try {
        controller.enqueue(encoder.encode("retry: 3000\n\n"));
        for await (const event of adapter.subscribe(lastEventId, signal)) {
          if (closed) break;
          const frame = `id: ${event.id}\ndata: ${JSON.stringify(event satisfies UnriftEvent)}\n\n`;
          controller.enqueue(encoder.encode(frame));
        }
      } catch {
        // client disconnected or adapter stream ended
      }
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
