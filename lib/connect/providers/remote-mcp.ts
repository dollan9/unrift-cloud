import { safeExternalFetch } from "@/lib/connect/ssrf";
import type { ConnectActionDefinition } from "@/lib/connect/types";
import { WorkspaceError } from "@/lib/workspace/types";

interface McpRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

async function callRemoteMcpRpc(
  endpointUrl: string,
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string>,
  allowLocalhostForTests = false,
): Promise<{ result: Record<string, unknown>; latencyMs: number }> {
  const t0 = Date.now();
  const res = await safeExternalFetch(endpointUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `unrift_${Date.now()}`,
      method,
      params,
    }),
    timeoutMs: 20_000,
    allowLocalhostForTests,
  });
  const latencyMs = Date.now() - t0;
  const ct = res.headers.get("content-type") ?? "";
  let parsed: McpRpcResponse | null = null;

  if (ct.includes("text/event-stream")) {
    const raw = await res.text();
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        const chunk = line.slice(5).trim();
        if (!chunk) continue;
        try {
          const candidate = JSON.parse(chunk) as McpRpcResponse;
          if (candidate.result || candidate.error) parsed = candidate;
        } catch {
          // ignore keepalive comments
        }
      }
    }
  } else {
    parsed = (await res.json().catch(() => null)) as McpRpcResponse | null;
  }

  if (!res.ok) {
    throw new WorkspaceError(
      res.status === 401 || res.status === 403 ? "UNAUTHORIZED" : "STORAGE_ERROR",
      `Remote MCP server returned HTTP ${res.status}${parsed?.error?.message ? `: ${parsed.error.message}` : ""}`,
      res.status === 401 || res.status === 403 ? 401 : 502,
    );
  }
  if (!parsed) {
    throw new WorkspaceError("STORAGE_ERROR", "Remote MCP server returned an empty or non-JSON-RPC response", 502);
  }
  if (parsed.error) {
    throw new WorkspaceError("STORAGE_ERROR", `Remote MCP error: ${parsed.error.message ?? "Unknown error"}`, 502);
  }
  return { result: parsed.result ?? {}, latencyMs };
}

/**
 * Performs live `initialize` + `tools/list` capability discovery against any Streamable HTTP Remote MCP server.
 */
export async function remoteMcpDiscoverTools(input: {
  endpointUrl: string;
  appSlug: string;
  bearerToken?: string;
  extraHeaders?: Record<string, string>;
  allowLocalhostForTests?: boolean;
}): Promise<{ protocolVersion: string; tools: ConnectActionDefinition[]; latencyMs: number }> {
  const headers: Record<string, string> = { ...(input.extraHeaders ?? {}) };
  if (input.bearerToken) headers.Authorization = `Bearer ${input.bearerToken}`;

  const init = await callRemoteMcpRpc(
    input.endpointUrl,
    "initialize",
    {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "unrift-connect", version: "1.0.0" },
    },
    headers,
    input.allowLocalhostForTests,
  );
  const listed = await callRemoteMcpRpc(input.endpointUrl, "tools/list", {}, headers, input.allowLocalhostForTests);
  const rawTools = Array.isArray(listed.result.tools) ? (listed.result.tools as Array<Record<string, unknown>>) : [];

  const tools: ConnectActionDefinition[] = rawTools.map((t) => {
    const rawName = String(t.name ?? "tool");
    const lower = rawName.toLowerCase();
    const access: "read" | "write" | "destructive" = /delete|remove|destroy|drop|purge|revoke/.test(lower)
      ? "destructive"
      : /create|update|edit|post|send|write|put|patch|add|set|run|exec/.test(lower)
        ? "write"
        : "read";
    return {
      id: `${input.appSlug}.${rawName}`,
      appSlug: input.appSlug,
      name: rawName,
      title: String(t.title ?? rawName),
      description: String(t.description ?? ""),
      access,
      idempotent: access === "read",
      inputSchema: (t.inputSchema && typeof t.inputSchema === "object"
        ? t.inputSchema
        : { type: "object", properties: {} }) as Record<string, unknown>,
      upstreamToolName: rawName,
    };
  });

  return {
    protocolVersion: String(init.result.protocolVersion ?? "2025-03-26"),
    tools,
    latencyMs: init.latencyMs + listed.latencyMs,
  };
}

/**
 * Executes a tool (`tools/call`) on a Remote MCP server.
 */
export async function remoteMcpExecuteTool(input: {
  endpointUrl: string;
  toolName: string;
  args: Record<string, unknown>;
  bearerToken?: string;
  extraHeaders?: Record<string, string>;
  allowLocalhostForTests?: boolean;
}): Promise<{ data: unknown; externalLatencyMs: number }> {
  const headers: Record<string, string> = { ...(input.extraHeaders ?? {}) };
  if (input.bearerToken) headers.Authorization = `Bearer ${input.bearerToken}`;

  const { result, latencyMs } = await callRemoteMcpRpc(
    input.endpointUrl,
    "tools/call",
    { name: input.toolName, arguments: input.args },
    headers,
    input.allowLocalhostForTests,
  );
  return { data: result, externalLatencyMs: latencyMs };
}
