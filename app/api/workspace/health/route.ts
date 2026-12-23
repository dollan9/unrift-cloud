import { getSystemHealth } from "@/lib/workspace/health";
import { wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return wsJson(await getSystemHealth());
  } catch (error) {
    return wsError(error);
  }
}
