import { getAdapter } from "@/lib/adapter";
import { errorResponse, json } from "@/lib/api/respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    return json({ job: await getAdapter().getJob(id) });
  } catch (error) {
    return errorResponse(error);
  }
}
