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
  const body = await readJson<{ backupId?: string }>(request);
  if (!body?.backupId) {
    return json({ error: "backupId is required", code: "VALIDATION" }, 400);
  }
  try {
    const preview = await getAdapter().previewRestore(body.backupId);
    return json({ preview });
  } catch (error) {
    return errorResponse(error);
  }
}
