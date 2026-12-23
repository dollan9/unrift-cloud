import { isIP } from "node:net";
import { WorkspaceError } from "@/lib/workspace/types";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "169.254.169.254",
  "0.0.0.0",
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // AWS/GCP/Azure link-local metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast/reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const clean = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (clean === "::1" || clean === "::") return true;
  if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA
  if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) return true; // link-local
  if (clean.startsWith("::ffff:")) {
    const v4 = clean.slice("::ffff:".length);
    if (isIP(v4) === 4) return isPrivateOrReservedIpv4(v4);
  }
  return false;
}

/**
 * Strict SSRF protection for external integration endpoints, OpenAPI servers, and Remote MCP URLs.
 * Blocks private networks, cloud metadata services, loopback addresses, credentials-in-URL, and unsafe schemes.
 */
export function assertSafeExternalUrl(rawUrl: string, options?: { allowLocalhostForTests?: boolean }): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new WorkspaceError("VALIDATION", "Invalid external URL", 400);
  }

  if (parsed.username || parsed.password) {
    throw new WorkspaceError("VALIDATION", "Embedded credentials in URLs are forbidden", 400);
  }

  const host = parsed.hostname.toLowerCase();
  const allowLocal = Boolean(options?.allowLocalhostForTests && process.env.NODE_ENV !== "production");

  if (!allowLocal) {
    if (parsed.protocol !== "https:") {
      throw new WorkspaceError("VALIDATION", "External integration endpoints must use HTTPS", 400);
    }
    if (BLOCKED_HOSTNAMES.has(host) || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
      throw new WorkspaceError("FORBIDDEN", `SSRF guard blocked disallowed host: ${host}`, 403);
    }
    const bare = host.replace(/^\[|\]$/g, "");
    const ipType = isIP(bare);
    if (ipType === 4 && isPrivateOrReservedIpv4(bare)) {
      throw new WorkspaceError("FORBIDDEN", `SSRF guard blocked private IPv4 address: ${bare}`, 403);
    }
    if (ipType === 6 && isPrivateOrReservedIpv6(bare)) {
      throw new WorkspaceError("FORBIDDEN", `SSRF guard blocked private IPv6 address: ${bare}`, 403);
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new WorkspaceError("VALIDATION", "Only http/https protocols are supported", 400);
  }

  return parsed;
}

/**
 * Fetches an external URL while preventing SSRF via redirect chains (`redirect: "manual"`).
 */
export async function safeExternalFetch(
  rawUrl: string,
  init: RequestInit & { timeoutMs?: number; allowLocalhostForTests?: boolean } = {},
): Promise<Response> {
  const { timeoutMs = 15_000, allowLocalhostForTests = false, ...fetchInit } = init;
  let current = assertSafeExternalUrl(rawUrl, { allowLocalhostForTests }).toString();

  for (let hop = 0; hop < 4; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(current, {
        ...fetchInit,
        redirect: "manual",
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return res;
        const nextUrl = new URL(loc, current).toString();
        assertSafeExternalUrl(nextUrl, { allowLocalhostForTests });
        current = nextUrl;
        continue;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new WorkspaceError("STORAGE_ERROR", "Too many redirects from external integration endpoint", 502);
}
