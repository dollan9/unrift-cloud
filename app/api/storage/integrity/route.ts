import { getAdapter } from "@/lib/adapter";
import { errorResponse, json, originGuard } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const job = await getAdapter().startIntegrityCheck();
    return json({ job }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
