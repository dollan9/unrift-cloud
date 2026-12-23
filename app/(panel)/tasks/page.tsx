import { TasksClient } from "@/components/workspace/TasksClient";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { TASKS_TABS } from "@/components/shell/HubTabs";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const params = await searchParams;
  const store = getWorkspaceStore();
  const [tasks, projects] = await Promise.all([store.listTasks(), store.listProjects()]);
  return (
    <>
      <PageHeader title="Tasks & Issues" subtitle="Lifecycle workflows, lease-based claiming, and evidence-backed completion." />
      <div className="page-body">
        <SectionTabs tabs={TASKS_TABS} ariaLabel="Tasks navigation" />
        <TasksClient initialTasks={tasks} projects={projects} openCreateInitially={params.new === "1"} />
      </div>
    </>
  );
}
