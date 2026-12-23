import { NextResponse } from "next/server";
import { getAgentInvitationsStore } from "@/lib/agents/invitations";
import { resolveBaseUrl } from "@/lib/connections/auth";
import type { AgentCapabilities } from "@/lib/agents/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public self-registration endpoint authenticated strictly via a single-use,
 * time-limited, replay-protected invitation code (`uinv_...`).
 *
 * Security invariants:
 * - Self-reported agent metadata (name, role, description, avatar, model) is strictly descriptive.
 * - Permissions and project scope are locked to what the owner selected when creating the invitation.
 * - Permanent credentials (`uc_...` / `ucr_...`) are issued ONLY upon successful exchange and returned once.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.inviteCode !== "string") {
      throw new WorkspaceError("VALIDATION", "inviteCode is required", 400);
    }

    const result = await getAgentInvitationsStore().enrollWithInvite({
      inviteCode: body.inviteCode,
      name: typeof body.name === "string" ? body.name : undefined,
      role: typeof body.role === "string" ? body.role : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      avatarUrl: typeof body.avatarUrl === "string" ? body.avatarUrl : null,
      modelName: typeof body.modelName === "string" ? body.modelName : null,
      externalAgentId: typeof body.externalAgentId === "string" ? body.externalAgentId : null,
      capabilityOverrides:
        body.capabilities && typeof body.capabilities === "object"
          ? (body.capabilities as Partial<AgentCapabilities>)
          : undefined,
      baseUrl: resolveBaseUrl(request),
    });

    return NextResponse.json(
      {
        ok: true,
        invitationId: result.invitationId,
        agent: {
          id: result.provisioned.agent.id,
          name: result.provisioned.agent.name,
          provider: result.provisioned.agent.providerName,
          platform: result.provisioned.agent.platformLabel,
          role: result.provisioned.agent.role,
          permissionProfile: result.provisioned.agent.permissionProfile,
          scopes: result.provisioned.agent.scopes,
        },
        accessToken: result.provisioned.accessToken,
        refreshToken: result.provisioned.refreshToken,
        tokenExpiresAt: result.provisioned.tokenExpiresAt,
        endpoints: result.endpoints,
        instructions: result.instructions,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const status = error instanceof WorkspaceError ? error.status : 400;
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Enrollment failed",
        code: error instanceof WorkspaceError ? error.code : "ERROR",
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
