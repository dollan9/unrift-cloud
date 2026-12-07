import { getAdapter } from "@/lib/adapter";
import type { BackupFrequency, BackupPolicy } from "@/lib/adapter/types";
import {
  errorResponse,
  json,
  originGuard,
  readJson,
} from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FREQUENCIES: BackupFrequency[] = ["hourly", "daily", "weekly"];

function invalid(message: string) {
  return json({ error: message, code: "VALIDATION" }, 400);
}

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
  if (!body || !Number.isInteger(body.version) || (body.version as number) < 0) {
    return invalid("version is required");
  }

  const change: Partial<Pick<BackupPolicy, "frequency" | "retentionDays" | "keepLast" | "alertThresholdPct">> & {
    version: number;
  } = { version: body.version as number };

  if ("frequency" in body) {
    if (!FREQUENCIES.includes(body.frequency as BackupFrequency)) {
      return invalid("frequency must be hourly, daily or weekly");
    }
    change.frequency = body.frequency as BackupFrequency;
  }
  if ("retentionDays" in body) {
    const value = body.retentionDays;
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 365) {
      return invalid("retentionDays must be an integer between 1 and 365");
    }
    change.retentionDays = value as number;
  }
  if ("keepLast" in body) {
    const value = body.keepLast;
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 365) {
      return invalid("keepLast must be an integer between 1 and 365");
    }
    change.keepLast = value as number;
  }
  if ("alertThresholdPct" in body) {
    const value = body.alertThresholdPct;
    if (!Number.isInteger(value) || (value as number) < 50 || (value as number) > 99) {
      return invalid("alertThresholdPct must be an integer between 50 and 99");
    }
    change.alertThresholdPct = value as number;
  }

  try {
    return json({ policy: await getAdapter().updatePolicy(change) });
  } catch (error) {
    return errorResponse(error);
  }
}
