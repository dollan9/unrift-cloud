import { SectionTabs } from "@/components/shell/SectionTabs";
import { ANALYTICS_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function SocialAnalyticsPage() {
  const stats = await getWorkspaceStore().getAnalytics();
  return (
    <>
      <PageHeader title="YouTube & Social Analytics" subtitle="External media and channel analytics integration status." />
      <div className="page-body">
        <SectionTabs tabs={ANALYTICS_TABS} ariaLabel="Analytics sections" />
        <div className="ws-empty">
          <h3>No external analytics source connected</h3>
          <p>{stats.social.reason} UNRIFT Cloud never fabricates views, retention, or revenue metrics.</p>
        </div>
      </div>
    </>
  );
}
