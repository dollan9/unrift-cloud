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
      sort: (["created", "size", "files", "status", "integrity"] as const).includes(
        params.get("sort") as "created",
      )
        ? (params.get("sort") as "created" | "size" | "files" | "status" | "integrity")
        : undefined,
      direction:
        params.get("direction") === "asc" || params.get("direction") === "desc"
          ? params.get("direction") as "asc" | "desc"
          : undefined,
    });
    return json({ backups });
  } catch (error) {
    return errorResponse(error);
  }
}
