import { AdapterError, type AdapterErrorCode } from "../types";

export interface HttpClientOptions {
  baseUrl: string;
  token: string;
  apiVersion?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
}

export interface RequestOptions {
  retries?: number;
  timeoutMs?: number;
  idempotencyKey?: string;
  ifMatch?: string | null;
  signal?: AbortSignal;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function backoff(attempt: number, random: () => number): number {
  return Math.round(250 * 2 ** attempt + random() * 120);
}

function mapStatus(status: number): AdapterErrorCode {
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 400 && status < 500) return "VALIDATION";
  if (status >= 500) return "UNAVAILABLE";
  return "PROTOCOL";
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

export class HttpClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly apiVersion: string;
  readonly defaultTimeoutMs: number;
  readonly defaultRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly randomImpl: () => number;

  constructor(options: HttpClientOptions) {
    const parsed = new URL(options.baseUrl);
    const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname);
    if (
      parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && loopback)
    ) {
      throw new AdapterError(
        "VALIDATION",
        "UNRIFT_BASE_URL must use https (http is allowed only for loopback development)",
      );
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.apiVersion = options.apiVersion || "v1";
    this.defaultTimeoutMs = options.timeoutMs ?? 8000;
    this.defaultRetries = options.retries ?? 2;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.randomImpl = options.randomImpl ?? Math.random;
  }

  url(path: string): string {
    return `${this.baseUrl}/api/${this.apiVersion}${path.startsWith("/") ? path : `/${path}`}`;
  }

  private headers(init?: HeadersInit, options: RequestOptions = {}): Headers {
    const headers = new Headers(init);
    headers.set("Authorization", `Bearer ${this.token}`);
    headers.set("Accept", headers.get("Accept") || "application/json");
    headers.set("X-Unrift-Protocol", "1.0");
    if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);
    if (options.ifMatch) headers.set("If-Match", options.ifMatch);
    return headers;
  }

  async raw(
    path: string,
    init: RequestInit = {},
    options: RequestOptions = {},
  ): Promise<Response> {
    const retries = options.retries ?? this.defaultRetries;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    let attempt = 0;
    let lastError: unknown = null;

    while (attempt <= retries) {
      if (options.signal?.aborted) {
        throw new AdapterError("UNAVAILABLE", "Request cancelled", { status: 499 });
      }
      const controller = new AbortController();
      let timedOut = false;
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, timeoutMs)
          : null;
      const onAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onAbort, { once: true });

      try {
        const response = await this.fetchImpl(this.url(path), {
          ...init,
          headers: this.headers(init.headers, options),
          signal: controller.signal,
          cache: "no-store",
        });
        if (response.ok) return response;

        if (isRetryableStatus(response.status) && attempt < retries) {
          const wait = retryAfterMs(response) ?? backoff(attempt, this.randomImpl);
          attempt += 1;
          await this.sleepImpl(wait);
          continue;
        }
        throw await this.toError(response);
      } catch (error) {
        if (options.signal?.aborted) {
          throw new AdapterError("UNAVAILABLE", "Request cancelled", { status: 499 });
        }
        if (error instanceof AdapterError) throw error;
        lastError = error;
        if (attempt >= retries) {
          throw new AdapterError(
            "UNAVAILABLE",
            timedOut
              ? "Unrift backend timed out"
              : "Unrift backend is unreachable",
            { status: 503, retryable: true, details: String(error) },
          );
        }
        attempt += 1;
        await this.sleepImpl(backoff(attempt, this.randomImpl));
      } finally {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      }
    }

    throw new AdapterError("UNAVAILABLE", "Unrift backend is unreachable", {
      status: 503,
      details: String(lastError),
    });
  }

  async json<T>(
    path: string,
    init: RequestInit = {},
    options: RequestOptions = {},
  ): Promise<T> {
    const response = await this.raw(path, init, options);
    try {
      return (await response.json()) as T;
    } catch {
      throw new AdapterError("PROTOCOL", "Unrift returned an invalid JSON response", {
        status: 502,
      });
    }
  }

  private async toError(response: Response): Promise<AdapterError> {
    let message = `Unrift request failed (${response.status})`;
    let details: unknown = null;
    try {
      const text = await response.text();
      if (text) {
        try {
          const body = JSON.parse(text) as { error?: string; code?: string; details?: unknown };
          if (body.error) message = body.error;
          details = body.details ?? body.code ?? null;
        } catch {
          message = text.slice(0, 240);
        }
      }
    } catch {
      // ignore body parsing problems
    }
    return new AdapterError(mapStatus(response.status), message, {
      status: response.status,
      retryable: isRetryableStatus(response.status),
      details,
    });
  }
}
