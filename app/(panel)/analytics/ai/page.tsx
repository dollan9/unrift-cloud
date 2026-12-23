import { SectionTabs } from "@/components/shell/SectionTabs";
import { ANALYTICS_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function AiAnalyticsPage() {
  const stats = await getWorkspaceStore().getAnalytics();
  return (
    <>
      <PageHeader title="AI Activity" subtitle="Real assistant registrations, handoffs, checkpoints, and knowledge growth." />
      <div className="page-body">
        <SectionTabs tabs={ANALYTICS_TABS} ariaLabel="Analytics sections" />
        <div className="ws-grid-4">
          <div className="ws-kpi"><span className="ws-kpi-label">Registered assistants</span><span className="ws-kpi-value">{stats.ai.registeredAssistants}</span></div>
          <div className="ws-kpi"><span className="ws-kpi-label">Active / running</span><span className="ws-kpi-value">{stats.ai.runningAssistants}</span></div>
          <div className="ws-kpi"><span className="ws-kpi-label">Handoffs</span><span className="ws-kpi-value">{stats.ai.handoffs}</span></div>
          <div className="ws-kpi"><span className="ws-kpi-label">Checkpoints</span><span className="ws-kpi-value">{stats.ai.checkpoints}</span></div>
        </div>
      </div>
    </>
  );
}
