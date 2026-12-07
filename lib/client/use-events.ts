"use client";

import { useEffect, useRef, useState } from "react";
import type { UnriftEvent } from "@/lib/adapter/types";

export type EventStreamStatus = "connecting" | "live" | "offline";

/**
 * Subscribes to the panel's SSE bridge. The connection is re-established by the
 * browser; the last event id is replayed so the consumer can reconcile missed
 * events. Handlers are read through a ref so a changing callback does not
 * restart the stream.
 */
export function useUnriftEvents(onEvent?: (event: UnriftEvent) => void) {
  const [status, setStatus] = useState<EventStreamStatus>("connecting");
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    let source: EventSource | null = null;
    let lastEventId = "";
    let closed = false;

    function connect() {
      if (closed) return;
      const url = lastEventId
        ? `/api/events?lastEventId=${encodeURIComponent(lastEventId)}`
        : "/api/events";
      source = new EventSource(url);
      source.onopen = () => setStatus("live");
      source.onerror = () => setStatus("offline");
      source.onmessage = (message) => {
        if (message.lastEventId) lastEventId = message.lastEventId;
        try {
          const event = JSON.parse(message.data) as UnriftEvent;
          setStatus("live");
          handlerRef.current?.(event);
        } catch {
          // Ignore malformed frames; the bridge is trusted but must not crash the UI.
        }
      };
    }

    connect();
    return () => {
      closed = true;
      source?.close();
    };
  }, []);

  return status;
}
