import { getAdapter } from "@/lib/adapter";
import { errorResponse, searchParams } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const path = searchParams(request).get("path");
  if (!path) {
    return new Response(JSON.stringify({ error: "path is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  try {
    const handle = await getAdapter().download({ path });
    return new Response(handle.stream, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(handle.bytes),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(handle.name)}`,
        "X-Checksum-Sha256": handle.checksum,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
