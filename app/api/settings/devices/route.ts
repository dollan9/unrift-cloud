import { getAdapter } from "@/lib/adapter";
import { errorResponse, json } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return json({ devices: await getAdapter().listDevices() });
  } catch (error) {
    return errorResponse(error);
  }
}
