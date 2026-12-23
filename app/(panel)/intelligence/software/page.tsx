import { IntelligenceClient } from "@/components/workspace/IntelligenceClient";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { INTELLIGENCE_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function SoftwareIntelPage() {
  const store = getWorkspaceStore();
  const [all, projects] = await Promise.all([store.listIntelligence(), store.listProjects()]);
  const allowed = ["software", "solution", "mistake", "lesson"] as const;
  return (
    <>
      <PageHeader title="Software Intelligence" subtitle="Verified technical solutions, mistakes, prevention fixes, and lessons." />
      <div className="page-body">
        <SectionTabs tabs={INTELLIGENCE_TABS} ariaLabel="Intelligence sections" />
        <IntelligenceClient
          initialItems={all.filter((i) => (allowed as readonly string[]).includes(i.kind))}
          projects={projects}
          defaultKind="solution"
          allowedKinds={[...allowed]}
        />
      </div>
    </>
  );
}
