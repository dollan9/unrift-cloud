import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PluginDetailClient } from "@/components/library/PluginDetailClient";
import { getPlugin, listEnrichedSkills } from "@/lib/library/store";

export const metadata: Metadata = { title: "Plugin Details" };
export const dynamic = "force-dynamic";

export default async function PluginDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [plugin, skills] = await Promise.all([
    getPlugin(id).catch(() => null),
    listEnrichedSkills().catch(() => []),
  ]);
  if (!plugin) notFound();

  const associatedSkills = skills.filter(
    (s) =>
      plugin.associatedSkillIds.includes(s.id) ||
      s.meta.associatedPluginIds.includes(plugin.id),
  );

  return (
    <div className="page-body" style={{ paddingTop: 22 }}>
      <PluginDetailClient initialPlugin={plugin} associatedSkills={associatedSkills} />
    </div>
  );
}
