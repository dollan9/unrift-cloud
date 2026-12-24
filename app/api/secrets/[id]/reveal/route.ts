import { requireOwnerSession } from "@/lib/secrets/guard";
import { revealSecret } from "@/lib/secrets/store";
import { wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The only route that returns a plaintext secret: owner session only,
 * POST only (never in a URL), no-store via wsJson.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await requireOwnerSession(request, { mutation: true });
  if (blocked) return blocked;
  try {
    const { id } = await params;
    return wsJson(await revealSecret(id));
  } catch (error) {
    return wsError(error);
  }
}
