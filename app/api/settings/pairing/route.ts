import { getAdapter } from "@/lib/adapter";
import { errorResponse, json, originGuard } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    return json({ pairing: await getAdapter().startPairing() }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
