import { HttpAdapter } from "./http/http-adapter";
import { DisconnectedAdapter, MockAdapter } from "./mock/mock-adapter";
import type { UnriftAdapter } from "./types";

const globalAdapter = globalThis as typeof globalThis & {
  __unriftAdapter?: UnriftAdapter;
};

function timeoutMs(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 8000;
}

export function getAdapter(): UnriftAdapter {
  if (globalAdapter.__unriftAdapter) return globalAdapter.__unriftAdapter;

  const mode = (process.env.UNRIFT_ADAPTER || "").trim().toLowerCase();
  if (mode === "mock") {
    globalAdapter.__unriftAdapter = new MockAdapter();
  } else if (mode === "http") {
    const baseUrl = process.env.UNRIFT_BASE_URL?.trim();
    const token = process.env.UNRIFT_API_TOKEN?.trim();
    if (!baseUrl || !token) {
      globalAdapter.__unriftAdapter = new DisconnectedAdapter(
        "Adapter mode is set to http, but UNRIFT_BASE_URL or UNRIFT_API_TOKEN is missing.",
      );
    } else {
      globalAdapter.__unriftAdapter = new HttpAdapter({
        baseUrl,
        token,
        apiVersion: process.env.UNRIFT_API_VERSION?.trim() || "v1",
        timeoutMs: timeoutMs(process.env.UNRIFT_TIMEOUT_MS),
      });
    }
  } else {
    globalAdapter.__unriftAdapter = new DisconnectedAdapter();
  }

  return globalAdapter.__unriftAdapter;
}

/** Test helper — forces a clean adapter on next call. */
export function resetAdapterForTests(): void {
  delete globalAdapter.__unriftAdapter;
}
