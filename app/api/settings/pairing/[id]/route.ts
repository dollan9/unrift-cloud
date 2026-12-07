import { getAdapter } from "@/lib/adapter";
import { errorResponse, json, originGuard } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    return json({ pairing: await getAdapter().getPairing(id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  const { id } = await context.params;
  try {
    return json({ pairing: await getAdapter().cancelPairing(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
