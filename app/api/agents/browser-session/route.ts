import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  AGENT_SESSION_COOKIE,
  AGENT_SESSION_TTL_SECONDS,
  agentSessionCookieOptions,
  createAgentSessionToken,
} from "@/lib/agents/browser-session";
import { getAgentsStore } from "@/lib/agents/store";
import { getAuthConfig } from "@/lib/auth/config";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Exchanges a valid Bearer agent integration token for a short-lived, isolated
 * HttpOnly `unrift_agent_session` browser cookie.
 *
 * Security invariants:
 * - Credentials are NEVER placed in URLs.
 * - The resulting cookie carries `role: "assistant"` (never `"owner"`).
 * - Server-side requests verify revocation state in PostgreSQL on every request.
 */
export async function POST(request: Request) {
  try {
    const config = getAuthConfig();
    if (!config?.sessionSecret) {
      throw new WorkspaceError("CONFIG_ERROR", "SESSION_SECRET not configured", 500);
    }
    const { connection } = await authenticateMachineRequest(request);
    const store = getAgentsStore();
    const agent = await store.getAgentByConnectionId(connection.id);
    if (!agent) {
      throw new WorkspaceError("NOT_FOUND", "No autonomous agent identity is linked to this token", 404);
    }
    if (agent.authState !== "authorized") {
      throw new WorkspaceError("FORBIDDEN", `Agent is ${agent.authState} and cannot start a browser session`, 403);
    }
    if (!agent.capabilityProfile.browserAccess) {
      throw new WorkspaceError(
        "UNSUPPORTED",
        `Browser session access is disabled or unsupported for ${agent.platformLabel}`,
        403,
      );
    }

    const sid = `abs_${randomBytes(12).toString("base64url")}`;
    const { token, expiresAt } = await createAgentSessionToken(config.sessionSecret, {
      sid,
      agentId: agent.id,
      connectionId: connection.id,
      ttlSeconds: AGENT_SESSION_TTL_SECONDS,
    });

    const record = await store.createBrowserSession({
      agentId: agent.id,
      connectionId: connection.id,
      scopes: agent.scopes,
      sessionToken: token,
      expiresAt,
    });

    const res = NextResponse.json(
      {
        ok: true,
        sessionId: record.id,
        agentId: agent.id,
        profilePath: `/agents/${agent.id}`,
        expiresAt,
        role: "assistant",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
    res.cookies.set(AGENT_SESSION_COOKIE, token, agentSessionCookieOptions(AGENT_SESSION_TTL_SECONDS));
    return res;
  } catch (error) {
    const status = error instanceof WorkspaceError ? error.status : 401;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Session exchange failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(AGENT_SESSION_COOKIE, "", { ...agentSessionCookieOptions(0), maxAge: 0 });
  return res;
}
