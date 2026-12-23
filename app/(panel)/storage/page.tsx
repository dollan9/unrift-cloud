import { HiDriveStorageOverview } from "@/components/storage/HiDriveStorage";
import { StorageDisconnected } from "@/components/storage/StorageDisconnected";
import { StorageView } from "@/components/storage/StorageView";
import { LoadError } from "@/components/ui/LoadError";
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
  let loadError: string | null = null;

  try {
    health = await adapter.health();
    if (health.status === "connected") {
      try {
        summary = await adapter.getStorageSummary();
      } catch (error) {
        loadError =
          error instanceof Error ? error.message : "Storage capacity could not be loaded.";
      }
      policy = await adapter.getPolicy().catch(() => null);
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : "The Unrift handshake failed.";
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
        <PageHeader title="Storage">
          {health.mode === "mock" ? <span className="badge">Mock</span> : null}
        </PageHeader>
        <div className="page-body">
          <HiDriveStorageOverview />
          <details className="ws-card details legacy-storage-details"><summary>VPS / legacy adapter storage</summary><div className="details-body">
          <p className="meta" style={{marginBottom:14}}>Separate adapter filesystem, explorer, backups and integrity controls. This is not your HiDrive plan.</p>
          {health.status === "connected" ? (
            <LoadError
              title="Legacy adapter storage could not be loaded"
              lead="The adapter is connected, but the storage summary failed."
              message={loadError}
              retryHref="/storage"
            />
          ) : (
            <StorageDisconnected health={health} />
          )}
          </div></details>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Storage">
        {health.mode === "mock" ? <span className="badge">Mock</span> : null}
      </PageHeader>
      <div className="page-body">
          <HiDriveStorageOverview />
          <details className="ws-card details legacy-storage-details"><summary>VPS / legacy adapter storage</summary><div className="details-body">
          <p className="meta" style={{marginBottom:14}}>Separate adapter filesystem, explorer, backups and integrity controls. This is not your HiDrive plan.</p>
        <StorageView
          summary={summary}
          timezone={timezone}
          alertThresholdPct={policy?.alertThresholdPct ?? null}
        />
        </div></details>
      </div>
    </>
  );
}
