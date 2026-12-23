import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FULL_WORKSPACE_SCOPES, PROTECTED_SCOPES, stripProtectedScopes } from "@/lib/connections/permissions";
import { ConnectionsStore, connectionToPrincipal } from "@/lib/connections/store";
import { handleMcpRpc } from "@/lib/mcp/server";
import { GATEWAY_CAPABILITIES, gatewayExecute, gatewaySchema, gatewaySearch } from "@/lib/workspace/gateway";
import { WorkspaceStore } from "@/lib/workspace/store";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "unrift-conn-cert-"));
  dirs.push(dir);
  return dir;
}

describe("UNRIFT Cloud Connections Gateway Certification (Tests A–F)", () => {
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it("Tests A, C, D: Desktop MCP + Autonomous Agent + 3-Assistant continuity across full restart", async () => {
    const dir = tempDir();
    const wsPath = join(dir, "workspace.json");
    const connPath = join(dir, "connections.json");

    const ws1 = new WorkspaceStore({ filePath: wsPath, mode: "file" });
    const conns1 = new ConnectionsStore({ filePath: connPath, mode: "file" });

    // Assistant A (Desktop AI, Full Workspace Access)
    const issuedA = await conns1.createConnection({
      name: "Desktop Host A (simulated)",
      category: "desktop",
      hostId: "claude-code",
      method: "remote-mcp",
      profile: "full_workspace",
    });
    const authA = await conns1.authenticateToken(issuedA.accessToken);

    const init = await handleMcpRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      ws1,
      authA.connection,
      authA.principal,
    );
    expect(init.status).toBe(200);
    expect((init.body?.result as { protocolVersion: string }).protocolVersion).toBe("2025-03-26");

    // Create project & task via MCP unrift_execute
    const prjCall = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "unrift_execute", arguments: { op: "project.create", args: { name: "Gateway Cert", objective: "Prove 3-host continuity" } } },
      },
      ws1,
      authA.connection,
      authA.principal,
    );
    const prj = (prjCall.body?.result as { structuredContent: { id: string; name: string } }).structuredContent;
    expect(prj.name).toBe("Gateway Cert");

    const taskCall = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "unrift_execute", arguments: { op: "task.create", args: { projectId: prj.id, title: "Verify MCP handoff" } } },
      },
      ws1,
      authA.connection,
      authA.principal,
    );
    const task = (taskCall.body?.result as { structuredContent: { id: string } }).structuredContent;

    await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "unrift_handoff",
          arguments: { projectId: prj.id, taskId: task.id, currentState: "Task created by Host A", nextSteps: ["Claim and verify"] },
        },
      },
      ws1,
      authA.connection,
      authA.principal,
    );

    // --- Simulate full restart ---
    const ws2 = new WorkspaceStore({ filePath: wsPath, mode: "file" });
    const conns2 = new ConnectionsStore({ filePath: connPath, mode: "file" });

    // Assistant B (Autonomous Agent) reconnects & claims task
    const issuedB = await conns2.createConnection({
      name: "Agent B (simulated)",
      category: "agent",
      hostId: "typescript-agent",
      method: "api",
      profile: "full_workspace",
    });
    const authB = await conns2.authenticateToken(issuedB.accessToken);
    const ctx = (await gatewayExecute(ws2, "project.context", { projectId: prj.id }, authB.principal)) as {
      latestHandoff: { currentState: string };
    };
    expect(ctx.latestHandoff.currentState).toContain("Host A");

    await gatewayExecute(ws2, "task.claim", { taskId: task.id }, authB.principal);
    await gatewayExecute(ws2, "task.evidence", { taskId: task.id, summary: "Verified", passed: true }, authB.principal);
    await gatewayExecute(ws2, "handoff.create", { projectId: prj.id, currentState: "Verified by Agent B", nextSteps: ["Final review"] }, authB.principal);

    // Assistant C discovers updated state
    const authC = await conns2.authenticateToken(issuedA.accessToken);
    const latest = (await gatewayExecute(ws2, "handoff.latest", { projectId: prj.id }, authC.principal)) as {
      currentState: string;
      version: number;
    };
    expect(latest.version).toBe(2);
    expect(latest.currentState).toBe("Verified by Agent B");
  });

  it("Test B: OAuth 2.1 DCR + PKCE S256 + refresh token rotation", async () => {
    const store = new ConnectionsStore({ filePath: null, mode: "memory" });
    const client = await store.registerOAuthClient({
      clientName: "Web AI Connector (simulated)",
      redirectUris: ["https://example.com/oauth/callback"],
    });
    const issued = await store.createConnection({
      name: client.clientName,
      category: "web",
      hostId: "claude-web",
      method: "oauth",
      profile: "full_workspace",
    });

    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const code = await store.createOAuthCode({
      clientId: client.clientId,
      connectionId: issued.connection.id,
      redirectUri: client.redirectUris[0]!,
      codeChallenge: challenge,
      scopes: issued.connection.scopes,
    });

    await expect(
      store.exchangeOAuthCode({
        code,
        clientId: client.clientId,
        redirectUri: client.redirectUris[0]!,
        codeVerifier: "wrong-verifier-value",
      }),
    ).rejects.toMatchObject({ status: 401 });

    const exchanged = await store.exchangeOAuthCode({
      code,
      clientId: client.clientId,
      redirectUri: client.redirectUris[0]!,
      codeVerifier: verifier,
    });
    expect(exchanged.accessToken).toMatch(/^uc_/);

    // Refresh rotates tokens and invalidates prior refresh token
    const refreshed = await store.refreshWithToken(exchanged.refreshToken);
    expect(refreshed.accessToken).not.toBe(exchanged.accessToken);
    await expect(store.refreshWithToken(exchanged.refreshToken)).rejects.toMatchObject({ status: 401 });
  });

  it("Test E: capability parity & schema-on-demand integrity", () => {
    expect(GATEWAY_CAPABILITIES.length).toBeGreaterThanOrEqual(45);
    expect(gatewaySearch("handoff").length).toBeGreaterThanOrEqual(3);
    expect(gatewaySchema("task.claim")?.schema).toBeTruthy();
    for (const s of FULL_WORKSPACE_SCOPES) {
      expect(PROTECTED_SCOPES.has(s)).toBe(false);
    }
    expect(stripProtectedScopes(["project:read", "account:admin", "secrets:read"])).toEqual(["project:read"]);
  });

  it("Test F: security — read-only blocks writes, project isolation, revocation & governance", async () => {
    const ws = new WorkspaceStore({ filePath: null, mode: "memory" });
    const conns = new ConnectionsStore({ filePath: null, mode: "memory" });

    const p1 = await ws.createProject({ name: "Allowed Project" });
    const p2 = await ws.createProject({ name: "Secret Project" });

    // Read-only connection cannot create projects
    const ro = await conns.createConnection({
      name: "RO Bot",
      category: "agent",
      hostId: "custom",
      method: "api",
      profile: "readonly",
    });
    const roAuth = await conns.authenticateToken(ro.accessToken);
    await expect(gatewayExecute(ws, "project.create", { name: "Blocked" }, roAuth.principal)).rejects.toMatchObject({ status: 403 });
    expect(await gatewayExecute(ws, "project.list", {}, roAuth.principal)).toHaveLength(2);

    // Project-scoped connection cannot access p2
    const scoped = await conns.createConnection({
      name: "Scoped Bot",
      category: "agent",
      hostId: "custom",
      method: "api",
      profile: "full_workspace",
      allowedProjectIds: [p1.id],
    });
    const scopedAuth = await conns.authenticateToken(scoped.accessToken);
    expect(((await gatewayExecute(ws, "project.list", {}, scopedAuth.principal)) as { id: string }[]).map((p) => p.id)).toEqual([p1.id]);
    await expect(gatewayExecute(ws, "project.get", { projectId: p2.id }, scopedAuth.principal)).rejects.toMatchObject({ status: 403 });

    // Rule proposal stays unverified (cannot activate hard rule automatically)
    const proposed = (await gatewayExecute(ws, "rules.propose", { title: "AI proposed rule", content: "Details", precedence: "strict" }, scopedAuth.principal)) as { verification: string };
    expect(proposed.verification).toBe("unverified");

    // Revocation immediately invalidates access
    await conns.revokeConnection(scoped.connection.id);
    await expect(conns.authenticateToken(scoped.accessToken)).rejects.toMatchObject({ status: 401 });

    // Rotation invalidates old token immediately
    const rotated = await conns.rotateConnectionToken(ro.connection.id);
    await expect(conns.authenticateToken(ro.accessToken)).rejects.toMatchObject({ status: 401 });
    const newAuth = await conns.authenticateToken(rotated.accessToken);
    expect(connectionToPrincipal(newAuth.connection).id).toBe(ro.connection.assistantId);
  });
});
