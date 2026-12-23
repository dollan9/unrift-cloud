import { IntelligenceClient } from "@/components/workspace/IntelligenceClient";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { INTELLIGENCE_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function DomainIntelPage() {
  const store = getWorkspaceStore();
  const [all, projects] = await Promise.all([store.listIntelligence(), store.listProjects()]);
  const allowed = ["domain", "blueprint", "preference"] as const;
  return (
    <>
      <PageHeader title="Domain Intelligence" subtitle="Verified domain knowledge, blueprints, and reusable work profiles." />
      <div className="page-body">
        <SectionTabs tabs={INTELLIGENCE_TABS} ariaLabel="Intelligence sections" />
        <IntelligenceClient
          initialItems={all.filter((i) => (allowed as readonly string[]).includes(i.kind))}
          projects={projects}
          defaultKind="domain"
          allowedKinds={[...allowed]}
        />
      </div>
    </>
  );
}
