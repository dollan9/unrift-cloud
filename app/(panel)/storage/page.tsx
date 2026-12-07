import Link from "next/link";
import { StorageDisconnected } from "@/components/storage/StorageDisconnected";
import { StorageView } from "@/components/storage/StorageView";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import type { AdapterHealth, BackupPolicy, StorageSummary } from "@/lib/adapter/types";
import { appTimezone } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

export default async function StoragePage() {
  const timezone = appTimezone();
  const adapter = getAdapter();
  let health: AdapterHealth;
  let summary: StorageSummary | null = null;
  let policy: BackupPolicy | null = null;

  try {
    health = await adapter.health();
    if (health.status === "connected") {
      summary = await adapter.getStorageSummary();
      policy = await adapter.getPolicy().catch(() => null);
    }
  } catch (error) {
    health = {
      status: "disconnected",
      mode: "unconfigured",
      protocolVersion: "1.0",
      endpointLabel: null,
      latencyMs: null,
      lastHandshakeAt: null,
      sse: "disconnected",
      message: error instanceof Error ? error.message : "The Unrift handshake failed.",
      capabilities: {
        overview: false,
        storage: false,
        explorer: false,
        downloads: false,
        backups: false,
        restore: false,
        integrity: false,
        pairing: false,
        devices: false,
        policy: false,
        events: false,
      },
    };
  }

  if (!summary) {
    return (
      <>
        <PageHeader
          eyebrow="Storage"
          title="Storage"
          subtitle="Capacity, explorer, backups and integrity. Read-only."
        >
          <Link href="/settings#connection" className="btn btn-secondary btn-sm">
            Connection settings
          </Link>
        </PageHeader>
        <div className="page-body">
          <StorageDisconnected health={health} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Storage"
        title="Storage"
        subtitle="Capacity, explorer, backups and integrity — everything is read through the Unrift adapter."
      >
        <span className="badge badge-mono">Read-only</span>
      </PageHeader>
      <div className="page-body">
        <StorageView
          summary={summary}
          timezone={timezone}
          alertThresholdPct={policy?.alertThresholdPct ?? null}
        />
      </div>
    </>
  );
}
