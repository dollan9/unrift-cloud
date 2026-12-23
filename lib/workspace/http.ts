import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AGENT_SESSION_COOKIE, verifyAgentSessionToken } from "@/lib/agents/browser-session";
import { getAgentsStore } from "@/lib/agents/store";
import { getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { authenticateMachineRequest } from "@/lib/connections/auth";
import { stripProtectedScopes } from "@/lib/connections/permissions";
import { OWNER_PRINCIPAL } from "./security";
import type { Principal } from "./types";
import { WorkspaceError } from "./types";

export function wsJson<T>(data: T, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function wsError(error: unknown) {
  if (error instanceof WorkspaceError) {
    return NextResponse.json(
      { error: error.message, code: error.code, details: error.details ?? null },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  const msg = error instanceof Error ? error.message : "Unexpected workspace error";
  return NextResponse.json(
    { error: msg, code: "INTERNAL" },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export async function resolvePrincipal(request?: Request): Promise<Principal> {
  if (request?.headers.get("authorization")?.startsWith("Bearer ")) {
    const { principal } = await authenticateMachineRequest(request);
    return principal;
  }

  const config = getAuthConfig();
  const session = await getCurrentSession();
  if (session) {
    return {
      ...OWNER_PRINCIPAL,
      name: config?.accountName || "Owner",
    };
  }

  // Isolated short-lived autonomous agent browser session — NEVER grants owner privileges.
  if (config?.sessionSecret) {
    const jar = await cookies();
    const agentCookie = jar.get(AGENT_SESSION_COOKIE)?.value;
    if (agentCookie) {
      const payload = await verifyAgentSessionToken(config.sessionSecret, agentCookie);
      if (!payload) {
        throw new WorkspaceError("UNAUTHENTICATED", "Agent browser session expired or invalid", 401);
      }
      const verified = await getAgentsStore().verifyBrowserSession(agentCookie);
      if (!verified) {
        throw new WorkspaceError("UNAUTHORIZED", "Agent session has been revoked or suspended", 401);
      }
      return {
        id: verified.agent.assistantId ?? verified.agent.id,
        name: verified.agent.name,
        role: "assistant",
        allowedProjectIds:
          verified.agent.allowedProjectIds === null ? null : [...verified.agent.allowedProjectIds],
        scopes: stripProtectedScopes(verified.agent.scopes),
      };
    }
  }

  throw new WorkspaceError("UNAUTHENTICATED", "Authentication required", 401);
}
