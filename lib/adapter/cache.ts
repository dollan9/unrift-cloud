interface CacheEntry<T> {
  value: T;
  at: number;
}

const g = globalThis as typeof globalThis & {
  __unriftSwrCache?: Map<string, CacheEntry<unknown>>;
  __unriftSwrInflight?: Map<string, Promise<unknown>>;
};

function cacheMap() {
  if (!g.__unriftSwrCache) g.__unriftSwrCache = new Map();
  return g.__unriftSwrCache;
}

function inflightMap() {
  if (!g.__unriftSwrInflight) g.__unriftSwrInflight = new Map();
  return g.__unriftSwrInflight;
}

/**
 * Stale-while-revalidate cache for slow upstream adapter calls.
 * Always returns cached data immediately when present, refreshing in background.
 */
export async function swrFetch<T>(
  key: string,
  loader: () => Promise<T>,
  opts: { ttlMs?: number; maxStaleMs?: number; coldTimeoutMs?: number } = {},
): Promise<{ value: T | null; stale: boolean; timedOut: boolean; error: string | null }> {
  const ttlMs = opts.ttlMs ?? 30_000;
  const maxStaleMs = opts.maxStaleMs ?? 15 * 60_000;
  const coldTimeoutMs = opts.coldTimeoutMs ?? 2000;

  const cache = cacheMap();
  const inflight = inflightMap();
  const entry = cache.get(key) as CacheEntry<T> | undefined;
  const age = entry ? Date.now() - entry.at : Number.POSITIVE_INFINITY;

  const startRefresh = (): Promise<T> => {
    const existing = inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = loader()
      .then((val) => {
        cache.set(key, { value: val, at: Date.now() });
        return val;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, p);
    return p;
  };

  if (entry && age < ttlMs) {
    return { value: entry.value, stale: false, timedOut: false, error: null };
  }

  if (entry && age < maxStaleMs) {
    void startRefresh().catch(() => {
      // Stale value stays served; error surfaced on next explicit diagnostics call.
    });
    return { value: entry.value, stale: true, timedOut: false, error: null };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raced = await Promise.race<{ ok: true; value: T } | { ok: false }>([
      startRefresh().then((value) => ({ ok: true as const, value })),
      new Promise<{ ok: false }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false }), coldTimeoutMs);
      }),
    ]);
    if (raced.ok) {
      return { value: raced.value, stale: false, timedOut: false, error: null };
    }
    return { value: null, stale: true, timedOut: true, error: `Upstream timed out (>${coldTimeoutMs}ms); warming in background` };
  } catch (err) {
    return {
      value: null,
      stale: false,
      timedOut: false,
      error: err instanceof Error ? err.message : "Upstream request failed",
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
