import { ProjectsClient } from "@/components/workspace/ProjectsClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const params = await searchParams;
  const projects = await getWorkspaceStore().listProjects();
  return (
    <>
      <PageHeader title="Projects" subtitle="Persistent projects shared across UNRIFT Cloud and compatible assistants." />
      <div className="page-body">
        <ProjectsClient initialProjects={projects} openCreateInitially={params.new === "1"} />
      </div>
    </>
  );
}
