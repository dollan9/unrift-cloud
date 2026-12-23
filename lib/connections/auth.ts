import { getConnectionsStore } from "./store";
import type { ConnectionRecord, Principal } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export function extractBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m?.[1]?.trim() || null;
}

/** Authenticates an external AI / agent / remote MCP request using its dedicated Bearer token. */
export async function authenticateMachineRequest(request: Request): Promise<{
  connection: ConnectionRecord;
  principal: Principal;
}> {
  const token = extractBearer(request);
  if (!token) {
    throw new WorkspaceError("UNAUTHORIZED", "Bearer integration token required", 401);
  }
  return getConnectionsStore().authenticateToken(token);
}

export function resolveBaseUrl(request: Request): string {
  const configured = process.env.UNRIFT_PUBLIC_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const proto = request.headers.get("x-forwarded-proto") || "https";
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "unrift-cloud.vercel.app";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
  return `${local ? "http" : proto}://${host}`;
}
