import { getAdapter } from "@/lib/adapter";
import {
  errorResponse,
  json,
  originGuard,
  readJson,
} from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return json({ policy: await getAdapter().getPolicy() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  const body = await readJson<Record<string, unknown>>(request);
  if (!body || typeof body.version !== "number") {
    return json({ error: "version is required", code: "VALIDATION" }, 400);
  }
  try {
    const policy = await getAdapter().updatePolicy({
      version: body.version,
      frequency: body.frequency as never,
      retentionDays: body.retentionDays as never,
      keepLast: body.keepLast as never,
      alertThresholdPct: body.alertThresholdPct as never,
    });
    return json({ policy });
  } catch (error) {
    return errorResponse(error);
  }
}
