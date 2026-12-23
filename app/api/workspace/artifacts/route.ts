import { originGuard, readJson, searchParams } from "@/lib/api/respond";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal, wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const principal = await resolvePrincipal();
    const projectId = searchParams(request).get("projectId") || undefined;
    return wsJson({ artifacts: await getWorkspaceStore().listArtifacts(projectId, principal) });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  try {
    const principal = await resolvePrincipal();
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const artifact = await getWorkspaceStore().registerArtifact(
      {
        projectId: typeof body.projectId === "string" ? body.projectId : "",
        name: typeof body.name === "string" ? body.name : "",
        kind: typeof body.kind === "string" ? (body.kind as never) : "artifact",
        location: typeof body.location === "string" ? (body.location as never) : "git",
        pathOrUrl: typeof body.pathOrUrl === "string" ? body.pathOrUrl : "",
        checksum: typeof body.checksum === "string" ? body.checksum : null,
        sizeBytes: typeof body.sizeBytes === "number" ? body.sizeBytes : null,
        branch: typeof body.branch === "string" ? body.branch : null,
        commitSha: typeof body.commitSha === "string" ? body.commitSha : null,
        prNumber: typeof body.prNumber === "number" ? body.prNumber : null,
      },
      principal,
    );
    return wsJson({ artifact }, 201);
  } catch (error) {
    return wsError(error);
  }
}
