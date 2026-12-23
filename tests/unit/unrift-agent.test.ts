import { describe, expect, it } from "vitest";
import { createAgentSessionToken, verifyAgentSessionToken } from "@/lib/agents/browser-session";
import { AgentInvitationsStore } from "@/lib/agents/invitations";
import { AGENT_PLATFORMS, getAgentPlatform } from "@/lib/agents/providers";
import { AgentsStore } from "@/lib/agents/store";
import { ConnectionsStore, getConnectionsStore } from "@/lib/connections/store";
import { GATEWAY_CAPABILITIES, gatewayExecute } from "@/lib/workspace/gateway";
import { WorkspaceStore } from "@/lib/workspace/store";

describe("UNRIFT Agent — Autonomous Agent Integration & Workforce Management", () => {
  it("keeps multiple agents from the same provider strictly distinct with separate identities", async () => {
    const store = new AgentsStore(true);
    const dotA = await store.registerAgent({
      name: "Market Dot",
      platformId: "chatgpt-dots",
      role: "Market Researcher",
      description: "Tracks competitors.",
      externalAgentId: "dot-1",
      permissionProfile: "collaborator",
      allowedProjectIds: ["prj_1"],
    });
    const dotB = await store.registerAgent({
      name: "Coordinator Dot",
      platformId: "chatgpt-dots",
      role: "Project Coordinator",
      description: "Tracks milestones.",
      externalAgentId: "dot-2",
      permissionProfile: "readonly",
      allowedProjectIds: ["prj_1"],
    });

    expect(dotA.agent.id).not.toBe(dotB.agent.id);
    expect(dotA.agent.providerId).toBe("openai");
    expect(dotB.agent.providerId).toBe("openai");
    expect(dotA.agent.permissionProfile).toBe("collaborator");
    expect(dotB.agent.permissionProfile).toBe("readonly");
    expect(dotA.accessToken).not.toBe(dotB.accessToken);

    const list = await store.listAgents({ providerId: "openai" });
    expect(list.length).toBe(2);
    expect((await store.listAgents({ role: "Market Researcher" })).length).toBe(1);
  });

  it("enforces honest platform capability profiles without simulating unsupported capabilities", () => {
    expect(AGENT_PLATFORMS.length).toBeGreaterThanOrEqual(6);
    const dots = getAgentPlatform("chatgpt-dots");
    const muse = getAgentPlatform("muse");
    const claude = getAgentPlatform("claude-agent");
    const gemini = getAgentPlatform("gemini-agent");
    const grok = getAgentPlatform("grok-agent");

    expect(dots.defaultCapabilities.remoteActivation).toBe(false);
    expect(dots.defaultCapabilities.browserAccess).toBe(false);
    expect(muse.defaultCapabilities.remoteActivation).toBe(false);
    expect(grok.defaultCapabilities.remoteActivation).toBe(false);
    expect(claude.defaultCapabilities.remoteMcp).toBe(true);
    expect(claude.defaultCapabilities.browserAccess).toBe(true);
    expect(gemini.defaultCapabilities.remoteMcp).toBe(true);
  });

  it("isolates short-lived agent browser sessions and revokes them immediately on suspension/revocation", async () => {
    const store = new AgentsStore(true);
    const provisioned = await store.registerAgent({
      name: "Claude Worker",
      platformId: "claude-agent",
      role: "Analyst",
      permissionProfile: "full_workspace",
    });

    const secret = "test-secret-0123456789abcdef0123456789abcdef";
    const { token, expiresAt } = await createAgentSessionToken(secret, {
      sid: "abs_test_01",
      agentId: provisioned.agent.id,
      connectionId: provisioned.connectionId,
      ttlSeconds: 1800,
    });

    const payload = await verifyAgentSessionToken(secret, token);
    expect(payload?.kind).toBe("agent");
    expect(payload?.agentId).toBe(provisioned.agent.id);

    await store.createBrowserSession({
      agentId: provisioned.agent.id,
      connectionId: provisioned.connectionId,
      scopes: provisioned.agent.scopes,
      sessionToken: token,
      expiresAt,
    });

    const valid = await store.verifyBrowserSession(token);
    expect(valid?.agent.id).toBe(provisioned.agent.id);

    // Revoking immediately kills active browser session
    await store.revokeAgent(provisioned.agent.id);
    expect(await store.verifyBrowserSession(token)).toBeNull();
  });

  it("handles enrollment access requests, heartbeats, private memory, messaging, and revocation cleanly", async () => {
    const store = new AgentsStore(true);
    const req = await store.createAccessRequest({
      requestedName: "Grok Trend Watcher",
      platformId: "grok-agent",
      role: "Trend Researcher",
      requestedProfile: "collaborator",
    });
    expect(req.status).toBe("pending");

    const approved = await store.approveAccessRequest(req.id);
    expect(approved.agent.name).toBe("Grok Trend Watcher");
    expect(approved.agent.authState).toBe("authorized");

    const hb = await store.recordHeartbeat(approved.agent.id, {
      status: "running",
      taskId: "tsk_demo",
      summary: "Scanning trend signals",
      modelName: "grok-3",
    });
    expect(hb.agent.connectionState).toBe("connected");
    expect(hb.agent.modelName).toBe("grok-3");

    const mem = await store.createPrivateMemory(approved.agent.id, {
      title: "Draft finding",
      content: "Short-form AI video tools grew faster in Q4.",
    });
    expect(mem.promotedIntelligenceId).toBeNull();

    const msg = await store.sendMessage({
      fromAgentId: approved.agent.id,
      fromName: approved.agent.name,
      toAgentId: approved.agent.id,
      kind: "finding",
      subject: "Q4 trend",
      body: "Ready for review.",
    });
    expect(msg.status).toBe("open");

    const activity = await store.listActivity(approved.agent.id);
    expect(activity.length).toBeGreaterThanOrEqual(4);
  });

  it("keeps Full Access free of owner/admin scopes and forces agent knowledge proposals unverified", async () => {
    const connStore = new ConnectionsStore({ filePath: null, mode: "memory" });
    const issued = await connStore.createConnection({
      name: "Full Access Agent",
      category: "agent",
      hostId: "custom-agent",
      method: "api",
      profile: "full_workspace",
    });
    expect(issued.connection.scopes).toContain("agent:read");
    expect(issued.connection.scopes).toContain("agent:communicate");
    expect(issued.connection.scopes).not.toContain("account:admin");
    expect(issued.connection.scopes).not.toContain("connections:admin");
    expect(issued.connection.scopes).not.toContain("secrets:read");

    const ws = new WorkspaceStore({ mode: "memory" } as never);
    const prop = (await gatewayExecute(
      ws,
      "agent.knowledge.propose",
      {
        title: "Agent hypothesis",
        content: "Cache hit rate improves by batching queries.",
        classification: "hypothesis",
      },
      {
        id: issued.connection.assistantId,
        name: "Full Access Agent",
        role: "assistant",
        allowedProjectIds: null,
        scopes: issued.connection.scopes,
      },
    )) as { verification: string; tags: string[] };

    expect(prop.verification).toBe("unverified");
    expect(prop.tags).toContain("classification:hypothesis");

    // Local-only resources report unavailable cleanly
    const locality = (await gatewayExecute(
      ws,
      "agent.resources.classify",
      {},
      {
        id: issued.connection.assistantId,
        name: "Full Access Agent",
        role: "assistant",
        allowedProjectIds: null,
        scopes: issued.connection.scopes,
      },
    )) as { desktopRequired: boolean; localOnly: { available: boolean } };
    expect(locality.desktopRequired).toBe(false);
    expect(locality.localOnly.available).toBe(false);
  });

  it("enrolls a Full Access agent with all operational scopes on its identity and actual bearer credential", async () => {
    const invStore = new AgentInvitationsStore(true);
    const created = await invStore.createInvitation({
      platformId: "chatgpt-dots",
      permissionProfile: "full_workspace",
      allowedProjectIds: ["prj_authorized"],
      baseUrl: "https://unrift-cloud.vercel.app",
    });
    const enrolled = await invStore.enrollWithInvite({
      inviteCode: created.inviteCode,
      name: "Full Access Dot",
      baseUrl: "https://unrift-cloud.vercel.app",
    });
    const { principal } = await getConnectionsStore().authenticateToken(enrolled.provisioned.accessToken);
    expect(enrolled.provisioned.agent.scopes).toEqual(principal.scopes);
    expect(GATEWAY_CAPABILITIES.filter(cap => !principal.scopes.includes(cap.scope))).toEqual([]);
    expect(principal.allowedProjectIds).toEqual(["prj_authorized"]);
    expect(principal.role).toBe("assistant");
    expect(principal.scopes).not.toContain("secrets:read");
    expect(principal.scopes).not.toContain("account:admin");
    expect(principal.scopes).not.toContain("permissions:grant");
  });

  it("enforces single-use, replay-proof agent invitations and locks owner permission profile", async () => {
    const invStore = new AgentInvitationsStore(true);
    const created = await invStore.createInvitation({
      platformId: "chatgpt-dots",
      permissionProfile: "readonly",
      allowedProjectIds: ["prj_safe"],
      ttlMinutes: 15,
      baseUrl: "https://unrift-cloud.vercel.app",
    });

    expect(created.inviteCode.startsWith("uinv_")).toBe(true);
    // Prompt must NEVER contain permanent Bearer tokens
    expect(created.prompt).not.toContain("uc_");
    expect(created.prompt).not.toContain("ucr_");
    expect(created.prompt).toContain(created.inviteCode);
    expect(created.providerUrl).toBe("https://chatgpt.com");

    const enrolled = await invStore.enrollWithInvite({
      inviteCode: created.inviteCode,
      name: "Strategy Dot",
      role: "Strategist",
      description: "Self-registered from OpenAI.",
      modelName: "gpt-5",
      baseUrl: "https://unrift-cloud.vercel.app",
    });
    expect(enrolled.provisioned.agent.name).toBe("Strategy Dot");
    expect(enrolled.provisioned.agent.permissionProfile).toBe("readonly");
    expect(enrolled.provisioned.agent.allowedProjectIds).toEqual(["prj_safe"]);
    expect(enrolled.provisioned.accessToken.startsWith("uc_")).toBe(true);

    // Replay attempt MUST fail with 409 CONFLICT
    await expect(
      invStore.enrollWithInvite({
        inviteCode: created.inviteCode,
        name: "Replay Attempt",
        baseUrl: "https://unrift-cloud.vercel.app",
      }),
    ).rejects.toThrow(/already been used/i);

    // Revoked invitation MUST fail
    const second = await invStore.createInvitation({
      platformId: "muse",
      permissionProfile: "collaborator",
      baseUrl: "https://unrift-cloud.vercel.app",
    });
    await invStore.revokeInvitation(second.invitation.id);
    await expect(
      invStore.enrollWithInvite({
        inviteCode: second.inviteCode,
        name: "Revoked Muse",
        baseUrl: "https://unrift-cloud.vercel.app",
      }),
    ).rejects.toThrow(/revoked/i);
  });
});
