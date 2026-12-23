import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { authenticateMachineRequest } from "@/lib/connections/auth";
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
  const session = await getCurrentSession();
  const config = getAuthConfig();
  if (!session) {
    throw new WorkspaceError("UNAUTHENTICATED", "Authentication required", 401);
  }
  return {
    ...OWNER_PRINCIPAL,
    name: config?.accountName || "Owner",
  };
}
