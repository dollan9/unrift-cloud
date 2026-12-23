import { AutomationsClient } from "@/components/workspace/AutomationsClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  const store = getWorkspaceStore();
  const [approvals, automations] = await Promise.all([store.listApprovals(), store.listAutomations()]);
  return (
    <>
      <PageHeader title="Automations & Approvals" subtitle="Event-driven rules with recursion guards and human approval inbox." />
      <div className="page-body">
        <AutomationsClient initialApprovals={approvals} initialAutomations={automations} />
      </div>
    </>
  );
}
