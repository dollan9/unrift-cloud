import { assertOwner } from "@/lib/workspace/security";
import { originGuard } from "@/lib/api/respond";
import { connectionToPrincipal, getConnectionsStore } from "@/lib/connections/store";
import { handleMcpRpc } from "@/lib/mcp/server";
import { getWorkspaceStore } from "@/lib/workspace";
import { gatewayExecute, gatewaySearch } from "@/lib/workspace/gateway";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    assertOwner(await resolvePrincipal());
    const { id } = await ctx.params;
    const store = getConnectionsStore();
    const safe = await store.getConnection(id);
    const ws = getWorkspaceStore();

    const steps: { check: string; ok: boolean; latencyMs: number; detail: string }[] = [];

    // 1. Check status & enabled state
    const activeOk = safe.enabled && safe.status !== "revoked";
    steps.push({
      check: "Credential & status",
      ok: activeOk,
      latencyMs: 0,
      detail: activeOk ? `Active (${safe.profile}, ${safe.scopes.length} scopes)` : `Connection is ${safe.status}`,
    });

    if (!activeOk) {
      return wsJson({ ok: false, steps });
    }

    const fakeConnRecord = { ...safe, tokenHash: "probe", refreshTokenHash: null };
    const principal = connectionToPrincipal(fakeConnRecord);

    // 2. MCP initialize negotiation
    const t1 = Date.now();
    const initRes = await handleMcpRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      ws,
      fakeConnRecord,
      principal,
    );
    steps.push({
      check: "MCP protocol negotiation",
      ok: initRes.status === 200 && Boolean(initRes.body && !("error" in initRes.body)),
      latencyMs: Date.now() - t1,
      detail: "Negotiated 2025-03-26 over Streamable HTTP",
    });

    // 3. Capability discovery
    const t2 = Date.now();
    const caps = gatewaySearch("");
    steps.push({
      check: "Capability discovery",
      ok: caps.length >= 40,
      latencyMs: Date.now() - t2,
      detail: `${caps.length} workspace operations discoverable`,
    });

    // 4. Read operation (workspace.overview or diagnostics depending on scopes)
    const t3 = Date.now();
    try {
      const readOp = principal.scopes.includes("project:read") ? "workspace.overview" : "diagnostics";
      await gatewayExecute(ws, readOp, {}, principal);
      steps.push({ check: `Authorized read (${readOp})`, ok: true, latencyMs: Date.now() - t3, detail: "Succeeded" });
    } catch (err) {
      steps.push({
        check: "Authorized read",
        ok: false,
        latencyMs: Date.now() - t3,
        detail: err instanceof Error ? err.message : "Failed",
      });
    }

    // 5. Project list verification
    const t4 = Date.now();
    try {
      const projects = (await gatewayExecute(ws, "project.list", {}, principal)) as unknown[];
      steps.push({
        check: "Project discovery",
        ok: true,
        latencyMs: Date.now() - t4,
        detail: `${projects.length} accessible project(s)`,
      });
    } catch (err) {
      steps.push({
        check: "Project discovery",
        ok: false,
        latencyMs: Date.now() - t4,
        detail: err instanceof Error ? err.message : "Denied or failed",
      });
    }

    const allOk = steps.every((s) => s.ok);
    return wsJson({ ok: allOk, steps });
  } catch (error) {
    return wsError(error);
  }
}
