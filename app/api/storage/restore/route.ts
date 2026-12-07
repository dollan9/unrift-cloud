import { getAdapter } from "@/lib/adapter";
import {
  errorResponse,
  json,
  originGuard,
  readJson,
} from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  const idempotencyKey = request.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return json({ error: "Idempotency-Key header is required", code: "VALIDATION" }, 400);
  }
  const body = await readJson<{ backupId?: string }>(request);
  if (!body?.backupId) {
    return json({ error: "backupId is required", code: "VALIDATION" }, 400);
  }
  try {
    const job = await getAdapter().startRestore({
      backupId: body.backupId,
      idempotencyKey,
    });
    return json({ job }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
