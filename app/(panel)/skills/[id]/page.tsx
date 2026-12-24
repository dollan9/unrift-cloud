import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SkillDetailClient } from "@/components/library/SkillDetailClient";
import { getEnrichedSkill, listPlugins } from "@/lib/library/store";

export const metadata: Metadata = { title: "Skill Details" };
export const dynamic = "force-dynamic";

export default async function SkillDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [skill, plugins] = await Promise.all([
    getEnrichedSkill(id).catch(() => null),
    listPlugins().catch(() => []),
  ]);
  if (!skill) notFound();

  const associatedPlugins = plugins.filter(
    (p) =>
      skill.meta.associatedPluginIds.includes(p.id) ||
      p.associatedSkillIds.includes(skill.id),
  );

  return (
    <div className="page-body" style={{ paddingTop: 22 }}>
      <SkillDetailClient initialSkill={skill} associatedPlugins={associatedPlugins} />
    </div>
  );
}
