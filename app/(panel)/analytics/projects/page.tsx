import { SectionTabs } from "@/components/shell/SectionTabs";
import { ANALYTICS_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function ProjectAnalyticsPage() {
  const stats = await getWorkspaceStore().getAnalytics();
  return (
    <>
      <PageHeader title="Project Analytics" subtitle="Derived strictly from real stored projects and tasks." />
      <div className="page-body">
        <SectionTabs tabs={ANALYTICS_TABS} ariaLabel="Analytics sections" />
        <div className="ws-grid-4" style={{ marginBottom: 14 }}>
          <div className="ws-kpi"><span className="ws-kpi-label">Total projects</span><span className="ws-kpi-value">{stats.projects.total}</span></div>
          <div className="ws-kpi"><span className="ws-kpi-label">Total tasks</span><span className="ws-kpi-value">{stats.tasks.total}</span></div>
          <div className="ws-kpi"><span className="ws-kpi-label">Verified w/ evidence</span><span className="ws-kpi-value">{stats.tasks.verifiedWithEvidence}</span></div>
          <div className="ws-kpi"><span className="ws-kpi-label">Blocked</span><span className="ws-kpi-value">{stats.tasks.blocked}</span></div>
        </div>
        <div className="ws-grid-2">
          <section className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 8 }}>Tasks by status</h3>
            {Object.keys(stats.tasks.byStatus).length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No task data yet.</p>
            ) : (
              Object.entries(stats.tasks.byStatus).map(([k, v]) => (
                <div key={k} className="health-row">
                  <span>{k.replace("_", " ")}</span>
                  <span className="mono">{v}</span>
                </div>
              ))
            )}
          </section>
          <section className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 8 }}>Tasks by priority</h3>
            {Object.keys(stats.tasks.byPriority).length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No task data yet.</p>
            ) : (
              Object.entries(stats.tasks.byPriority).map(([k, v]) => (
                <div key={k} className="health-row">
                  <span>{k}</span>
                  <span className="mono">{v}</span>
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </>
  );
}
