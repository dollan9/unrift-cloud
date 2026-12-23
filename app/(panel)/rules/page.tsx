import { IntelligenceClient } from "@/components/workspace/IntelligenceClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function RulesPage() {
  const store = getWorkspaceStore();
  const [all, projects] = await Promise.all([store.listIntelligence({ kind: "rule" }), store.listProjects()]);
  return (
    <>
      <PageHeader title="Rules" subtitle="Strict, contextual, and advisory governance rules across global and project scopes." />
      <div className="page-body">
        <IntelligenceClient initialItems={all} projects={projects} defaultKind="rule" allowedKinds={["rule"]} />
      </div>
    </>
  );
}
