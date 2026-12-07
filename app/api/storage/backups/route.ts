import { getAdapter } from "@/lib/adapter";
import { errorResponse, json, searchParams } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = searchParams(request);
  try {
    const backups = await getAdapter().listBackups({
      cursor: params.get("cursor"),
      limit: Math.min(50, Math.max(1, Number(params.get("limit") || 10))),
    });
    return json({ backups });
  } catch (error) {
    return errorResponse(error);
  }
}
