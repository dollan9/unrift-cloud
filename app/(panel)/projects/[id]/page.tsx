import { notFound } from "next/navigation";
import { ProjectDetailClient } from "@/components/workspace/ProjectDetailClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const store = getWorkspaceStore();
  let project;
  try {
    project = await store.getProject(id);
  } catch {
    notFound();
  }
  const [tasks, milestones, docs, checkpoints, handoffs, artifacts, context] = await Promise.all([
    store.listTasks({ projectId: project.id }),
    store.listMilestones(project.id),
    store.listDocs({ projectId: project.id }),
    store.listCheckpoints(project.id),
    store.listHandoffs(project.id),
    store.listArtifacts(project.id),
    store.buildProjectContext(project.id),
  ]);

  return (
    <>
      <PageHeader title={project.name} subtitle={project.objective || `Project ${project.id}`} />
      <div className="page-body">
        <ProjectDetailClient
          project={project}
          initialTasks={tasks}
          initialMilestones={milestones}
          initialDocs={docs}
          initialCheckpoints={checkpoints}
          initialHandoffs={handoffs}
          initialArtifacts={artifacts}
          initialContext={context}
        />
      </div>
    </>
  );
}
