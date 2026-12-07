export function requestIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return headers.get("x-real-ip") || "local";
}

/**
 * Rejects cross-origin browser requests on state-changing endpoints.
 * Non-browser clients without Origin are allowed but combined with
 * JSON-only bodies and SameSite cookies.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!host) return false;
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  return true;
}

export function safeNextPath(value: string | null | undefined): string {
  if (!value || typeof value !== "string") return "/";
  if (/[\\\u0000-\u001f\u007f]/.test(value) || /%5c/i.test(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, "https://unrift.invalid");
  } catch {
    return "/";
  }
  if (url.origin !== "https://unrift.invalid") return "/";
  if (url.pathname.startsWith("/login")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
