import { getAdapter } from "@/lib/adapter";
import { parseLimit } from "@/lib/api/params";
import { errorResponse, json, searchParams } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = searchParams(request);
  try {
    const listing = await getAdapter().listDirectory({
      path: params.get("path") || "/",
      cursor: params.get("cursor"),
      limit: parseLimit(params.get("limit"), 25, 100),
      search: params.get("search") || undefined,
      sort: (["name", "size", "modified"] as const).includes(
        params.get("sort") as "name",
      )
        ? (params.get("sort") as "name" | "size" | "modified")
        : undefined,
      direction:
        params.get("direction") === "asc" || params.get("direction") === "desc"
          ? params.get("direction") as "asc" | "desc"
          : undefined,
    });
    return json({ listing });
  } catch (error) {
    return errorResponse(error);
  }
}
