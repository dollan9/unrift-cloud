import { UniverseClient } from "@/components/workspace/UniverseClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function UniversePage() {
  const graph = await getWorkspaceStore().getGraph();
  return (
    <>
      <PageHeader title="Universe" subtitle="Live relationship graph across projects, tasks, docs, intelligence, and handoffs." />
      <div className="page-body">
        <UniverseClient nodes={graph.nodes} edges={graph.edges} />
      </div>
    </>
  );
}
