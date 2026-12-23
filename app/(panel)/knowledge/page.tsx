import { KnowledgeClient } from "@/components/workspace/KnowledgeClient";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { KNOWLEDGE_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function KnowledgePage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const params = await searchParams;
  const store = getWorkspaceStore();
  const [docs, projects] = await Promise.all([store.listDocs(), store.listProjects()]);
  return (
    <>
      <PageHeader title="Knowledge" subtitle="Versioned Markdown documents, provenance, and verification state." />
      <div className="page-body">
        <SectionTabs tabs={KNOWLEDGE_TABS} ariaLabel="Knowledge sections" />
        <KnowledgeClient initialDocs={docs} projects={projects} openCreateInitially={params.new === "1"} />
      </div>
    </>
  );
}
