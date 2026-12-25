import { NextResponse, type NextRequest } from "next/server";
import { AGENT_SESSION_COOKIE, verifyAgentSessionToken } from "@/lib/agents/browser-session";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";

const PUBLIC_PATHS = new Set([
  "/login",
  "/signup",
  "/api/auth/login",
  "/api/auth/signup",
  "/api/auth/signup/verify",
  // Machine-facing routes authenticate via Bearer integration tokens or OAuth/PKCE inside each handler.
  "/api/mcp",
  "/api/gateway/search",
  "/api/gateway/execute",
  "/api/gateway/openapi.json",
  "/api/oauth/register",
  "/api/oauth/token",
  "/api/oauth/device-info",
  "/api/devices/register",
  "/api/devices/heartbeat",
  "/api/devices/revoke",
  "/api/cloud-sync",
  "/api/agents/browser-session",
  "/api/agents/enroll",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/mcp",
]);

function isPublic(pathname: string, method: string, hasBearer: boolean): boolean {
  if (pathname === "/api/internal/knowledge-archive" && method === "POST") return true; // HMAC-verified inside the handler.
  if (PUBLIC_PATHS.has(pathname)) return true;
  // POST /api/agents/requests reaches the handler without a session so invite-gated creation can run;
  // the handler rejects unless the owner is signed in or a valid enrollment invite is supplied.
  if (pathname === "/api/agents/requests" && method === "POST") return true;
  // Incoming HMAC-verified UNRIFT Connect webhooks
  if (/^\/api\/connect\/webhooks\/[^/]+$/.test(pathname)) return true;
  // Authenticated machine Bearer access to private artifact upload/download, Connect, and Agents APIs
  if (
    hasBearer &&
    (pathname === "/api/workspace/artifacts/upload" ||
      /^\/api\/workspace\/artifacts\/[^/]+\/download$/.test(pathname) ||
      pathname.startsWith("/api/connect/") ||
      pathname.startsWith("/api/agents/"))
  ) {
    return true;
  }
  return false;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const secret = process.env.SESSION_SECRET;
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session =
    secret && token ? await verifySession(secret, token) : null;
  const agentToken = request.cookies.get(AGENT_SESSION_COOKIE)?.value;
  const agentSession =
    !session && secret && agentToken ? await verifyAgentSessionToken(secret, agentToken) : null;

  if (pathname === "/login" || pathname === "/signup") {
    if (session) return NextResponse.redirect(new URL("/", request.url));
    if (agentSession) return NextResponse.redirect(new URL(`/agents/${agentSession.agentId}`, request.url));
    return NextResponse.next();
  }

  const hasBearer = Boolean(request.headers.get("authorization")?.startsWith("Bearer "));
  if (isPublic(pathname, request.method, hasBearer)) return NextResponse.next();

  if (!session && !agentSession) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Authentication required", code: "UNAUTHENTICATED" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    const rawUrl = new URL(request.url);
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${rawUrl.search}`);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt|manifest.webmanifest).*)",
  ],
};
