import { getAdapter } from "@/lib/adapter";
import { errorResponse, json, searchParams } from "@/lib/api/respond";
import { isValidDateKey, todayKey } from "@/lib/format/time";
import { appTimezone } from "@/lib/auth/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = searchParams(request);
  const date = params.get("date") || todayKey(appTimezone());
  if (!isValidDateKey(date)) {
    return json({ error: "date must be YYYY-MM-DD", code: "VALIDATION" }, 400);
  }
  try {
    const overview = await getAdapter().getOverview(date);
    return json({ overview });
  } catch (error) {
    return errorResponse(error);
  }
}
