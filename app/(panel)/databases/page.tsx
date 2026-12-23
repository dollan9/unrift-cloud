import { DatabasesClient } from "@/components/workspace/DatabasesClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function DatabasesPage() {
  const databases = await getWorkspaceStore().listDatabases();
  return (
    <>
      <PageHeader title="Databases" subtitle="Single source of truth across Table, List, Board, Calendar, and Gallery views." />
      <div className="page-body">
        <DatabasesClient initialDatabases={databases} />
      </div>
    </>
  );
}
