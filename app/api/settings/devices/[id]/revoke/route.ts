import { getAdapter } from "@/lib/adapter";
import { errorResponse, json, originGuard } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  const { id } = await context.params;
  try {
    return json({ device: await getAdapter().revokeDevice(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
