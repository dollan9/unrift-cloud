import { AiCenterClient } from "@/components/workspace/AiCenterClient";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { AI_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function AiCenterPage() {
  const store = getWorkspaceStore();
  const [assistants, handoffs] = await Promise.all([store.listAssistants(), store.listHandoffs()]);
  return (
    <>
      <PageHeader title="AI Center" subtitle="Connected assistants, capabilities, truthful execution states, and handoffs." />
      <div className="page-body">
        <SectionTabs tabs={AI_TABS} ariaLabel="AI Center navigation" />
        <AiCenterClient initialAssistants={assistants} handoffs={handoffs} />
      </div>
    </>
  );
}
