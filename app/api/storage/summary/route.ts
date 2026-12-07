import { getAdapter } from "@/lib/adapter";
import { errorResponse, json } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return json({ summary: await getAdapter().getStorageSummary() });
  } catch (error) {
    return errorResponse(error);
  }
}
