import type { Metadata } from "next";
import { SkillsLibraryClient } from "@/components/library/SkillsLibraryClient";
import { listEnrichedSkills } from "@/lib/library/store";

export const metadata: Metadata = { title: "Skills" };
export const dynamic = "force-dynamic";

export default async function SkillsPage() {
  const skills = await listEnrichedSkills().catch(() => []);
  return (
    <div className="page-body">
      <SkillsLibraryClient initialSkills={skills} />
    </div>
  );
}
