import { IntelligenceClient } from "@/components/workspace/IntelligenceClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function SkillsPage() {
  const store = getWorkspaceStore();
  const [all, projects] = await Promise.all([store.listIntelligence({ kind: "skill" }), store.listProjects()]);
  return (
    <>
      <PageHeader title="Skills" subtitle="Reusable skills and verified procedures discoverable by compatible assistants." />
      <div className="page-body">
        <IntelligenceClient initialItems={all} projects={projects} defaultKind="skill" allowedKinds={["skill"]} />
      </div>
    </>
  );
}
