import { getAdapter } from "@/lib/adapter";
import { parseLimit } from "@/lib/api/params";
import { errorResponse, json, searchParams } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = searchParams(request);
  try {
    const backups = await getAdapter().listBackups({
      cursor: params.get("cursor"),
      limit: parseLimit(params.get("limit"), 10, 50),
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
