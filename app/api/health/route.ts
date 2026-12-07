import { getAdapter } from "@/lib/adapter";
import { json } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const adapter = getAdapter();
  const health = await adapter.health();
  return json({ health });
}
