import Link from "next/link";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { TASKS_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function RoadmapsPage() {
  const store = getWorkspaceStore();
  const [projects, milestones, tasks] = await Promise.all([
    store.listProjects(),
    store.listMilestones(),
    store.listTasks(),
  ]);
  return (
    <>
      <PageHeader title="Roadmaps" subtitle="Cross-project milestones, dependencies, and delivery progress." />
      <div className="page-body">
        <SectionTabs tabs={TASKS_TABS} ariaLabel="Tasks navigation" />
        {projects.length === 0 ? (
          <div className="ws-empty">
            <h3>No active projects on roadmap</h3>
            <p>Create a project and add milestones to track execution progress.</p>
            <Link href="/projects?new=1" className="btn btn-primary btn-sm">New project</Link>
          </div>
        ) : (
          <div className="ws-grid">
            {projects.map((p) => {
              const pTasks = tasks.filter((t) => t.projectId === p.id);
              const done = pTasks.filter((t) => t.status === "done" || t.status === "verified").length;
              const pct = pTasks.length ? Math.round((done / pTasks.length) * 100) : 0;
              const pMilestones = milestones.filter((m) => m.projectId === p.id);
              return (
                <section key={p.id} className="ws-card">
                  <div className="ws-card-head">
                    <Link href={`/projects/${p.id}`} className="ws-card-title" style={{ textDecoration: "none" }}>{p.name}</Link>
                    <span className="mono" style={{ fontSize: 12 }}>{done}/{pTasks.length} verified/done ({pct}%)</span>
                  </div>
                  <div className="ws-bar-track" style={{ marginBottom: 10 }}>
                    <div className="ws-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                  {pMilestones.length === 0 ? (
                    <span style={{ fontSize: 12, color: "var(--text-faint)" }}>No milestones defined yet.</span>
                  ) : (
                    pMilestones.map((m) => (
                      <div key={m.id} className="health-row">
                        <span>{m.title}</span>
                        <span className="mono" style={{ fontSize: 11 }}>{m.dueDate ?? "No due date"} · {m.status}</span>
                      </div>
                    ))
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
