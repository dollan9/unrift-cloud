import { DatabasesClient } from "@/components/workspace/DatabasesClient";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { KNOWLEDGE_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function DatabasesPage() {
  const databases = await getWorkspaceStore().listDatabases();
  return (
    <>
      <PageHeader title="Databases" subtitle="Single source of truth across Table, List, Board, Calendar, and Gallery views." />
      <div className="page-body">
        <SectionTabs tabs={KNOWLEDGE_TABS} ariaLabel="Knowledge sections" />
        <DatabasesClient initialDatabases={databases} />
      </div>
    </>
  );
}
