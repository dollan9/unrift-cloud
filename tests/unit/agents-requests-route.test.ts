import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/agents/requests/route";
import { AgentInvitationsStore } from "@/lib/agents/invitations";
import { AgentsStore } from "@/lib/agents/store";

vi.mock("@/lib/auth/current", () => ({
  getCurrentSession: vi.fn(async () => null),
}));

describe("POST /api/agents/requests", () => {
  beforeEach(() => {
    const g = globalThis as typeof globalThis & {
      __unriftAgents?: AgentsStore;
      __unriftAgentInvitations?: AgentInvitationsStore;
    };
    g.__unriftAgents = new AgentsStore(true);
    g.__unriftAgentInvitations = new AgentInvitationsStore(true);
  });

  it("rejects unauthenticated requests without an enrollment invitation", async () => {
    const response = await POST(
      new Request("https://unrift-test.invalid/api/agents/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestedName: "Probe Agent" }),
      }),
    );
    expect(response.status).toBe(401);
    const json = (await response.json()) as { code?: string };
    expect(json.code).toBe("UNAUTHENTICATED");
  });

  it("accepts a valid enrollment invitation without an owner session", async () => {
    const invitations = new AgentInvitationsStore(true);
    const created = await invitations.createInvitation({
      platformId: "custom-agent",
      permissionProfile: "collaborator",
      baseUrl: "https://unrift-test.invalid",
    });
    const g = globalThis as typeof globalThis & { __unriftAgentInvitations?: AgentInvitationsStore };
    g.__unriftAgentInvitations = invitations;

    const response = await POST(
      new Request("https://unrift-test.invalid/api/agents/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inviteCode: created.inviteCode,
          requestedName: "Invited Agent",
        }),
      }),
    );
    expect(response.status).toBe(201);
    const json = (await response.json()) as { request: { requestedProfile: string; platformId: string } };
    expect(json.request.requestedProfile).toBe("collaborator");
    expect(json.request.platformId).toBe("custom-agent");
  });
});