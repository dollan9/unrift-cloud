import { ChannelsClient } from "@/components/workspace/ChannelsClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function ChannelsPage() {
  const store = getWorkspaceStore();
  const [channels, projects] = await Promise.all([store.listChannels(), store.listProjects()]);
  const initialMessages = channels[0] ? await store.listMessages(channels[0].id) : [];
  return (
    <>
      <PageHeader title="Channels" subtitle="Structured coordination for humans, assistants, and automations." />
      <div className="page-body">
        <ChannelsClient initialChannels={channels} initialMessages={initialMessages} projects={projects} />
      </div>
    </>
  );
}
