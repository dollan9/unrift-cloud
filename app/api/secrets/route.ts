import { readJson } from "@/lib/api/respond";
import { requireOwnerSession } from "@/lib/secrets/guard";
import { createSecret, listSecrets, validateSecretInput } from "@/lib/secrets/store";
import { wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Metadata only — secret values are never included in list responses. */
export async function GET(request: Request) {
  const blocked = await requireOwnerSession(request);
  if (blocked) return blocked;
  try {
    return wsJson({ secrets: await listSecrets() });
  } catch (error) {
    return wsError(error);
  }
}

export async function POST(request: Request) {
  const blocked = await requireOwnerSession(request, { mutation: true });
  if (blocked) return blocked;
  try {
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const input = validateSecretInput(body, { requireValue: true });
    return wsJson({ secret: await createSecret(input) }, 201);
  } catch (error) {
    return wsError(error);
  }
}
