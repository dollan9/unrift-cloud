import { SyncClient } from "@/components/workspace/SyncClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function SyncPage() {
  const sync = await getWorkspaceStore().getSyncState(0);
  return (
    <>
      <PageHeader title="Synchronization" subtitle="Incremental change cursor, conflict resolution, and portable SHA-256 snapshot export." />
      <div className="page-body">
        <SyncClient
          currentSeq={sync.currentSeq}
          changes={sync.changes}
          initialConflicts={sync.conflicts}
          updatedAt={sync.updatedAt}
        />
      </div>
    </>
  );
}
