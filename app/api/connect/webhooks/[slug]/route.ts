import { NextResponse } from "next/server";
import { getConnectStore } from "@/lib/connect/store";
import { redactSecrets } from "@/lib/workspace/security";
import { WorkspaceError } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Durable incoming webhook receiver for UNRIFT Connect.
 * Verifies HMAC-SHA256 signatures when configured on a connected account,
 * deduplicates by delivery ID, and records structured event summaries.
 */
export async function POST(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await ctx.params;
    const rawBody = await request.text();
    if (rawBody.length > 1024 * 1024) {
      throw new WorkspaceError("VALIDATION", "Webhook payload exceeds 1 MiB limit", 413);
    }
    const parsed = (() => {
      try {
        return JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return { raw: redactSecrets(rawBody.slice(0, 400)) };
      }
    })();

    const deliveryId =
      request.headers.get("x-github-delivery") ||
      request.headers.get("x-webhook-id") ||
      request.headers.get("x-request-id") ||
      "";
    const eventType =
      request.headers.get("x-github-event") ||
      request.headers.get("x-event-type") ||
      String(parsed.type ?? parsed.event ?? "webhook.event");
    const signatureHeader =
      request.headers.get("x-hub-signature-256") ||
      request.headers.get("x-unrift-signature-256") ||
      request.headers.get("x-signature-256");

    const store = getConnectStore();
    // Look up webhook secret on connected account if configured
    let webhookSecret: string | null = null;
    const accts = await store.listAccounts(slug);
    for (const a of accts) {
      const internal = await store.getAccountInternal(a.id);
      if (internal) {
        const sec = await store.getAccountSecrets(internal);
        if (sec.webhookSecret) {
          webhookSecret = sec.webhookSecret;
          break;
        }
      }
    }

    const result = await store.ingestWebhook({
      connectorSlug: slug,
      deliveryId,
      eventType,
      rawBody,
      signatureHeader,
      webhookSecret,
      payloadSummary: {
        keys: Object.keys(parsed).slice(0, 20),
        action: typeof parsed.action === "string" ? parsed.action : undefined,
        title: typeof parsed.title === "string" ? redactSecrets(parsed.title).slice(0, 160) : undefined,
      },
    });

    return NextResponse.json(
      { ok: true, deduplicated: result.deduplicated, eventId: result.event.id, verified: result.event.verified },
      { status: result.deduplicated ? 200 : 202, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const status = err instanceof WorkspaceError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook processing failed" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
