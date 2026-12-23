import { FilesClient } from "@/components/workspace/FilesClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function FilesPage() {
  const store = getWorkspaceStore();
  const [artifacts, projects] = await Promise.all([store.listArtifacts(), store.listProjects()]);
  return (
    <>
      <PageHeader title="Files & Artifacts" subtitle="Explicitly tracks whether each artifact lives in Cloud, Git, Local disk, or External storage." />
      <div className="page-body">
        <FilesClient initialArtifacts={artifacts} projects={projects} />
      </div>
    </>
  );
}
