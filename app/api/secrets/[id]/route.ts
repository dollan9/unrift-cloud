import { readJson } from "@/lib/api/respond";
import { requireOwnerSession } from "@/lib/secrets/guard";
import { deleteSecret, updateSecret, validateSecretInput } from "@/lib/secrets/store";
import { wsError, wsJson } from "@/lib/workspace/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Update metadata; a new value is optional (empty keeps the stored one). */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await requireOwnerSession(request, { mutation: true });
  if (blocked) return blocked;
  try {
    const { id } = await params;
    const body = await readJson<Record<string, unknown>>(request);
    if (!body) return wsJson({ error: "Invalid JSON body", code: "VALIDATION" }, 400);
    const input = validateSecretInput(body, { requireValue: false });
    return wsJson({ secret: await updateSecret(id, input) });
  } catch (error) {
    return wsError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await requireOwnerSession(request, { mutation: true });
  if (blocked) return blocked;
  try {
    const { id } = await params;
    await deleteSecret(id);
    return wsJson({ ok: true });
  } catch (error) {
    return wsError(error);
  }
}
